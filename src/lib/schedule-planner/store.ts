/**
 * Writes for the schedule planner: rotations, the draft, and publishing it.
 *
 * A draft is `PlannedShift` rows, never `Shift` rows, so nothing staff can see
 * changes until {@link publishPlan} creates the real shifts.
 *
 * Concurrency (AGENTS.md "Concurrency guards"): starting a plan and saving a
 * rotation lock the department row; every change to a draft locks its plan row
 * and re-checks it is still a DRAFT, so a placement can't slip past a publish.
 * Publishing then takes the locks every schedule writer takes (`lockSchedules`,
 * then `User` rows) and re-checks each shift against the live schedule.
 * Results are typed, never thrown.
 */
import type { Prisma } from "@prisma/client";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { schedulePolicyFor, type SchedulePolicy, type ScheduleShift } from "@/lib/schedule-rules";
import { lockSchedules } from "@/lib/shifts/workload";
import { lockActiveAccount } from "@/lib/staff/active-account";
import { formatDayKey } from "@/lib/staffing/audit";
import { formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { addDaysToKey, dayKeysBetween, hospitalDate, hospitalInstant } from "@/lib/timezone";
import { MAX_REASON_LENGTH } from "@/lib/unit-schedule/place";
import {
  blockMessages,
  CONTEXT_DAYS,
  draftScheduleShift,
  evaluateDraftShift,
  fillFromRotation,
  templateWindow,
  type PlanPerson,
  type SkippedDay,
} from "./fill";
import { planDayKeys, planPeriod, planPeriodLabel, validatePlanPeriod, type PlanPeriod } from "./period";
import { rotationShifts, validateFillRange, validateRotation, type RotationPattern } from "./rotation";
import { ROSTER_ROLES, isRosterRole } from "@/lib/roles/access-role";

type Tx = Prisma.TransactionClient;

/** `ShiftActivity.action` for a shift created by publishing a schedule. */
export const SCHEDULE_PUBLISHED_ACTION = "SCHEDULE_PUBLISHED";
/** `ShiftActivity.action` for a live shift filled in from a person's rotation. */
export const ROTATION_FILLED_ACTION = "ROTATION_FILLED";

/** A whole unit's draft is checked in one go; the 5 s default is too tight for a big unit. */
const BULK = { timeout: 30_000, maxWait: 10_000 };

export interface PersonDay extends SkippedDay {
  userId: string;
  name: string;
}

export interface DraftShift {
  id: string;
  userId: string;
  date: string;
  templateId: string;
  fromRotation: boolean;
}

export interface PlanFailure {
  ok: false;
  message: string;
}

export type FillResult = { ok: true; message: string; skipped: PersonDay[] } | PlanFailure;
export type PlacePlannedResult =
  | { ok: true; shift: DraftShift; message: string; headsUp: string[] }
  | { ok: false; reason: "STALE" | "BLOCKED" | "NEEDS_REASON"; message: string; issues: string[] };
export type PublishResult =
  | { ok: true; message: string; period: string; notify: { userId: string; count: number }[] }
  | { ok: false; message: string; conflicts: PersonDay[] };
export type PlanResult = { ok: true; message: string } | PlanFailure;

const GONE = "This draft was just published or discarded. The page now shows the latest.";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const draftSelect = { id: true, userId: true, date: true, templateId: true, fromRotation: true } as const;

async function loadUnit(tx: Tx, departmentId: string) {
  const unit = await tx.department.findUnique({
    where: { id: departmentId },
    include: { hospital: { select: { name: true, minRestHours: true } }, shiftTemplates: true },
  });
  return unit && { ...unit, templates: new Map(unit.shiftTemplates.map((t) => [t.id, t])) };
}
type Unit = NonNullable<Awaited<ReturnType<typeof loadUnit>>>;

async function lockDepartment(tx: Tx, departmentId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Department" WHERE "id" = ${departmentId} FOR UPDATE`;
}

/** The unit's draft, locked for this transaction; null when it is gone or already published. */
async function lockDraft(tx: Tx, departmentId: string, planId: string) {
  await tx.$queryRaw`SELECT "id" FROM "SchedulePlan" WHERE "id" = ${planId} FOR UPDATE`;
  return tx.schedulePlan.findFirst({ where: { id: planId, departmentId, status: "DRAFT" } });
}

interface LoadedPerson extends PlanPerson {
  name: string;
  /** Null when they can be scheduled on this unit; otherwise why not. */
  notSchedulable: string | null;
}

/**
 * Everything the checker needs about each person between two days: live shifts
 * everywhere, declared availability, and (while drafting) their shifts in
 * other units' drafts.
 */
async function loadPeople(
  tx: Tx,
  unit: Unit,
  userIds: string[],
  fromKey: string,
  toKey: string,
  opts: { otherDrafts: boolean }
): Promise<Map<string, LoadedPerson>> {
  const firstKey = addDaysToKey(fromKey, -CONTEXT_DAYS);
  const lastKey = addDaysToKey(toKey, CONTEXT_DAYS);
  const window = {
    startsAt: { lt: hospitalInstant(addDaysToKey(lastKey, 1)) },
    endsAt: { gt: hospitalInstant(firstKey) },
  };
  const [users, shifts, availability, drafts] = await Promise.all([
    tx.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        name: true,
        role: true,
        position: true,
        deactivatedAt: true,
        departmentMemberships: { select: { departmentId: true } },
      },
    }),
    tx.shift.findMany({
      where: { assignedWorkerId: { in: userIds }, status: { not: "CANCELLED" }, ...window },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        departmentId: true,
        assignedWorkerId: true,
        department: { select: { name: true } },
      },
    }),
    tx.availability.findMany({
      where: { userId: { in: userIds }, ...window },
      select: { userId: true, startsAt: true, endsAt: true, status: true },
    }),
    opts.otherDrafts
      ? tx.plannedShift.findMany({
          where: {
            userId: { in: userIds },
            date: { gte: firstKey, lte: lastKey },
            plan: { status: "DRAFT", departmentId: { not: unit.id } },
          },
          include: { template: true, plan: { select: { department: { select: { id: true, name: true } } } } },
        })
      : [],
  ]);

  const out = new Map<string, LoadedPerson>();
  for (const u of users) {
    const departmentIds = u.departmentMemberships.map((m) => m.departmentId);
    const live: ScheduleShift[] = shifts
      .filter((s) => s.assignedWorkerId === u.id)
      .map((s) => ({
        id: s.id,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        status: s.status,
        departmentId: s.departmentId,
        departmentName: s.department.name,
      }));
    const drafted: ScheduleShift[] = drafts
      .filter((d) => d.userId === u.id)
      .map((d) => ({
        id: d.id,
        ...templateWindow(d.date, d.template),
        status: "ASSIGNED",
        departmentId: d.plan.department.id,
        departmentName: `${d.plan.department.name} draft`,
      }));
    out.set(u.id, {
      name: u.name,
      position: u.position,
      departmentIds,
      shifts: [...live, ...drafted],
      availability: availability.filter((a) => a.userId === u.id),
      notSchedulable: u.deactivatedAt
        ? "Account is deactivated"
        : !isRosterRole(u.role) || !departmentIds.includes(unit.id)
          ? `Not on the ${unit.name} roster`
          : null,
    });
  }
  return out;
}

/** Draw rotations into the draft for people who have no rotation-made shifts in it. */
async function drawRotations(
  tx: Tx,
  unit: Unit,
  plan: PlanPeriod & { id: string },
  rotations: (RotationPattern & { userId: string })[],
  now: Date
): Promise<{ placed: number; skipped: PersonDay[] }> {
  const dayKeys = planDayKeys(plan);
  const policy = schedulePolicyFor(unit.hospital);
  const userIds = rotations.map((r) => r.userId);
  const [people, kept] = [
    await loadPeople(tx, unit, userIds, dayKeys[0], dayKeys[dayKeys.length - 1], { otherDrafts: true }),
    await tx.plannedShift.findMany({ where: { planId: plan.id, userId: { in: userIds } }, select: draftSelect }),
  ];
  const rows: Prisma.PlannedShiftCreateManyInput[] = [];
  const skipped: PersonDay[] = [];
  for (const rotation of rotations) {
    const person = people.get(rotation.userId);
    if (!person || person.notSchedulable) continue;
    const result = fillFromRotation({
      rotation,
      dayKeys,
      templates: unit.templates,
      person,
      kept: kept.filter((k) => k.userId === rotation.userId),
      unit,
      now,
      policy,
    });
    rows.push(...result.placed.map((p) => ({ planId: plan.id, userId: rotation.userId, ...p, fromRotation: true })));
    skipped.push(...result.skipped.map((s) => ({ ...s, userId: rotation.userId, name: person.name })));
  }
  await tx.plannedShift.createMany({ data: rows });
  return { placed: rows.length, skipped };
}

function skippedNote(skipped: PersonDay[]): string {
  return skipped.length ? ` ${plural(skipped.length, "rotation day")} didn't fit and ${skipped.length === 1 ? "was" : "were"} left out.` : "";
}

/** Start the unit's next schedule: a draft with everyone's rotation already drawn in. */
export async function createPlan(
  actorId: string,
  input: { departmentId: string; firstMonth: string; months: number },
  now = new Date()
): Promise<FillResult> {
  const invalid = validatePlanPeriod(input.firstMonth, input.months, hospitalDate(now));
  if (invalid) return { ok: false, message: invalid };
  const outcome = await guardedTransaction<FillResult, FillResult>(async (tx) => {
    await lockDepartment(tx, input.departmentId);
    const unit = await loadUnit(tx, input.departmentId);
    if (!unit) return { ok: false, message: "That unit no longer exists." };
    const existing = await tx.schedulePlan.findFirst({ where: { departmentId: unit.id, status: "DRAFT" } });
    if (existing) {
      return { ok: false, message: `A draft for ${planPeriodLabel(existing)} was already started. Finish or discard it first.` };
    }
    const period = planPeriod(input.firstMonth, input.months);
    const plan = await tx.schedulePlan.create({ data: { departmentId: unit.id, ...period, createdById: actorId } });
    const rotations = await tx.staffRotation.findMany({ where: { departmentId: unit.id }, include: { days: true } });
    const { placed, skipped } = await drawRotations(tx, unit, plan, rotations, now);
    return {
      ok: true,
      message: `Draft started for ${planPeriodLabel(period)} with ${plural(placed, "shift")} from rotations.${skippedNote(skipped)}`,
      skipped,
    };
  }, BULK);
  return outcome.ok ? outcome.value : outcome.result;
}

export interface SaveRotationInput extends RotationPattern {
  departmentId: string;
  userId: string;
  /** The version the editor opened with; null when there was no rotation. */
  expectedVersion: number | null;
}

/**
 * Save (or, with no working days, remove) a person's rotation. When the unit
 * has a draft open, their rotation-made shifts in it are redrawn; shifts
 * placed by hand stay.
 */
export async function saveRotation(actorId: string, input: SaveRotationInput, now = new Date()): Promise<FillResult> {
  const invalid = validateRotation(input);
  if (invalid) return { ok: false, message: invalid };
  const outcome = await guardedTransaction<FillResult, FillResult>(async (tx) => {
    await lockDepartment(tx, input.departmentId);
    const unit = await loadUnit(tx, input.departmentId);
    if (!unit) return { ok: false, message: "That unit no longer exists." };
    if (input.days.some((d) => !unit.templates.has(d.templateId))) {
      return { ok: false, message: "A shift type in this rotation no longer exists for this unit. Reload the page." };
    }
    const user = await tx.user.findFirst({
      where: {
        id: input.userId,
        role: { in: ROSTER_ROLES },
        deactivatedAt: null,
        departmentMemberships: { some: { departmentId: unit.id } },
      },
      select: { name: true },
    });
    if (!user) return { ok: false, message: `That person is no longer on the ${unit.name} roster.` };

    const key = { departmentId_userId: { departmentId: unit.id, userId: input.userId } };
    const current = await tx.staffRotation.findUnique({ where: key });
    if ((current?.version ?? null) !== input.expectedVersion) {
      return { ok: false, message: `${user.name}'s rotation was just changed by someone else. Close this and open it again to see the latest.` };
    }

    if (input.days.length === 0) {
      if (current) await tx.staffRotation.delete({ where: { id: current.id } });
    } else {
      const days = { create: input.days.map(({ dayIndex, templateId }) => ({ dayIndex, templateId })) };
      const pattern = { weeks: input.weeks, startsOn: input.startsOn };
      if (current) {
        await tx.staffRotationDay.deleteMany({ where: { rotationId: current.id } });
        await tx.staffRotation.update({
          where: { id: current.id },
          data: { ...pattern, version: { increment: 1 }, days },
        });
      } else {
        await tx.staffRotation.create({ data: { departmentId: unit.id, userId: input.userId, ...pattern, days } });
      }
    }
    await tx.auditLog.create({
      data: {
        actorId,
        hospitalId: unit.hospitalId,
        action: input.days.length ? "ROTATION_SAVED" : "ROTATION_REMOVED",
        targetType: "User",
        targetId: input.userId,
        metadata: { departmentId: unit.id, weeks: input.weeks, startsOn: input.startsOn, shifts: input.days.length },
      },
    });

    const saved = input.days.length ? `${user.name}'s rotation is saved.` : `${user.name} no longer has a rotation.`;
    const open = await tx.schedulePlan.findFirst({ where: { departmentId: unit.id, status: "DRAFT" }, select: { id: true } });
    const plan = open && (await lockDraft(tx, unit.id, open.id));
    if (!plan) return { ok: true, message: saved, skipped: [] };

    await tx.plannedShift.deleteMany({
      where: { planId: plan.id, userId: input.userId, fromRotation: true, date: { gte: hospitalDate(now) } },
    });
    const { placed, skipped } = input.days.length
      ? await drawRotations(tx, unit, plan, [input], now)
      : { placed: 0, skipped: [] };
    return { ok: true, message: `${saved} The draft now has ${plural(placed, "shift")} from it.${skippedNote(skipped)}`, skipped };
  }, BULK);
  return outcome.ok ? outcome.value : outcome.result;
}

export interface PlacePlannedInput {
  departmentId: string;
  planId: string;
  userId: string;
  date: string;
  templateId: string;
  /** The draft shift the cell showed, which this one replaces; null for an empty cell. */
  replacesId: string | null;
  reason: string | null;
}

/** Put a person on a shift in the draft, or change the one already there that day. */
export async function placePlannedShift(input: PlacePlannedInput, now = new Date()): Promise<PlacePlannedResult> {
  const fail = (reason: "STALE" | "BLOCKED" | "NEEDS_REASON", message: string, issues: string[] = []): PlacePlannedResult => ({
    ok: false,
    reason,
    message,
    issues,
  });
  const outcome = await guardedTransaction<PlacePlannedResult, PlacePlannedResult>(async (tx) => {
    const plan = await lockDraft(tx, input.departmentId, input.planId);
    if (!plan) return fail("STALE", GONE);
    const month = input.date.slice(0, 7);
    if (month < plan.firstMonth || month > plan.lastMonth) return fail("BLOCKED", "That day is outside this schedule.");
    const unit = await loadUnit(tx, input.departmentId);
    const template = unit?.templates.get(input.templateId);
    if (!unit || !template) return fail("STALE", "That shift type no longer exists for this unit. Reload the page.");
    const person = (await loadPeople(tx, unit, [input.userId], input.date, input.date, { otherDrafts: true })).get(input.userId);
    if (!person) return fail("STALE", "That person no longer exists.");
    if (person.notSchedulable) return fail("BLOCKED", `${person.name} can't be scheduled: ${person.notSchedulable}.`);

    const mine = await tx.plannedShift.findMany({ where: { planId: plan.id, userId: input.userId }, select: draftSelect });
    const there = mine.find((s) => s.date === input.date) ?? null;
    if ((there?.id ?? null) !== input.replacesId) {
      return fail("STALE", `Someone else just changed ${person.name}'s ${formatDayKey(input.date)}. The draft now shows the latest.`);
    }

    const evaluation = evaluateDraftShift({
      date: input.date,
      template,
      person,
      draft: mine
        .filter((s) => s !== there)
        .map((s) => draftScheduleShift(s.id, s.date, unit.templates.get(s.templateId)!, unit)),
      unit,
      now,
      policy: schedulePolicyFor(unit.hospital),
    });
    const what = `${person.name} on ${templateDisplayName(template)} ${formatTemplateRange(template)} on ${formatDayKey(input.date)}`;
    if (evaluation.blocked) {
      const lines = blockMessages(evaluation);
      return fail("BLOCKED", `Can't put ${what}: ${lines[0]}.`, lines);
    }
    const reason = input.reason?.trim().slice(0, MAX_REASON_LENGTH) || null;
    if (evaluation.needsReason && !reason) {
      const lines = evaluation.issues.filter((i) => i.severity === "NEEDS_REASON").map((i) => i.message);
      return fail("NEEDS_REASON", `Give a reason to put ${what}.`, lines);
    }
    if (there) await tx.plannedShift.delete({ where: { id: there.id } });
    const shift = await tx.plannedShift.create({
      data: { planId: plan.id, userId: input.userId, date: input.date, templateId: template.id, reason },
      select: draftSelect,
    });
    return {
      ok: true,
      shift,
      message: `${person.name}: ${templateDisplayName(template)} on ${formatDayKey(input.date)}.`,
      headsUp: evaluation.issues.map((i) => i.message),
    };
  });
  return outcome.ok ? outcome.value : outcome.result;
}

export async function removePlannedShift(input: { departmentId: string; planId: string; id: string }): Promise<PlanResult> {
  const outcome = await guardedTransaction<PlanResult, PlanResult>(async (tx) => {
    if (!(await lockDraft(tx, input.departmentId, input.planId))) return { ok: false, message: GONE };
    const shift = await tx.plannedShift.findFirst({
      where: { id: input.id, planId: input.planId },
      include: { user: { select: { name: true } } },
    });
    if (!shift) return { ok: false, message: "Someone else just changed that day. The draft now shows the latest." };
    await tx.plannedShift.delete({ where: { id: shift.id } });
    return { ok: true, message: `Removed ${shift.user.name} from ${formatDayKey(shift.date)}.` };
  });
  return outcome.ok ? outcome.value : outcome.result;
}

/** Throw the draft away. Rotations and the live schedule are untouched. */
export async function discardPlan(actorId: string, input: { departmentId: string; planId: string }): Promise<PlanResult> {
  const outcome = await guardedTransaction<PlanResult, PlanResult>(async (tx) => {
    const plan = await lockDraft(tx, input.departmentId, input.planId);
    if (!plan) return { ok: false, message: GONE };
    const shifts = await tx.plannedShift.count({ where: { planId: plan.id } });
    await tx.schedulePlan.delete({ where: { id: plan.id } });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "SCHEDULE_DRAFT_DISCARDED",
        targetType: "Department",
        targetId: input.departmentId,
        metadata: { firstMonth: plan.firstMonth, lastMonth: plan.lastMonth, shifts },
      },
    });
    return { ok: true, message: `The draft for ${planPeriodLabel(plan)} was discarded.` };
  });
  return outcome.ok ? outcome.value : outcome.result;
}

/** Create ASSIGNED shifts, each with its activity row. The caller has locked and checked the people. */
async function createLiveShifts(
  tx: Tx,
  unit: Unit,
  actorId: string,
  people: Map<string, LoadedPerson>,
  rows: readonly { userId: string; date: string; templateId: string; reason?: string | null }[],
  activity: { action: string; details: (name: string) => string }
): Promise<number> {
  const shifts = await tx.shift.createManyAndReturn({
    data: rows.map((r) => {
      const roleNeeded = people.get(r.userId)!.position!.trim();
      return {
        title: `${unit.name} (${unit.code}) - ${roleNeeded}`,
        unit: unit.unitLabel ?? unit.code,
        departmentId: unit.id,
        roleNeeded,
        location: unit.location ?? unit.hospital?.name ?? unit.name,
        ...templateWindow(r.date, unit.templates.get(r.templateId)!),
        status: "ASSIGNED" as const,
        assignedWorkerId: r.userId,
        createdById: actorId,
        hospitalId: unit.hospitalId,
        notes: r.reason ? `Scheduled with a reason: ${r.reason}` : null,
      };
    }),
    select: { id: true, assignedWorkerId: true },
  });
  await tx.shiftActivity.createMany({
    data: shifts.map((s) => ({
      shiftId: s.id,
      actorId,
      action: activity.action,
      details: activity.details(people.get(s.assignedWorkerId!)!.name),
    })),
  });
  return shifts.length;
}

/**
 * Turn the draft into the live schedule: one ASSIGNED shift per draft shift,
 * all or nothing. Each is re-checked against the live schedule first, since
 * availability, sick calls and other units' shifts can change while a draft
 * sits; any that no longer fit are returned and nothing is published. Reasons
 * were asked for when shifts were placed, so only blocks count here.
 */
export async function publishPlan(
  actorId: string,
  input: { departmentId: string; planId: string },
  now = new Date()
): Promise<PublishResult> {
  const outcome = await guardedTransaction<PublishResult, PublishResult>(async (tx) => {
    const plan = await lockDraft(tx, input.departmentId, input.planId);
    if (!plan) return { ok: false, message: GONE, conflicts: [] };
    const unit = await loadUnit(tx, input.departmentId);
    const drafts = await tx.plannedShift.findMany({ where: { planId: plan.id }, orderBy: [{ date: "asc" }, { id: "asc" }] });
    if (!unit || drafts.length === 0) {
      return { ok: false, message: "There are no shifts in this draft yet.", conflicts: [] };
    }
    const userIds = Array.from(new Set(drafts.map((d) => d.userId))).sort();
    await lockSchedules(tx, userIds);
    for (const id of userIds) await lockActiveAccount(tx, id);

    const dayKeys = planDayKeys(plan);
    const people = await loadPeople(tx, unit, userIds, dayKeys[0], dayKeys[dayKeys.length - 1], { otherDrafts: false });
    const conflicts = findConflicts(drafts, people, unit, now, schedulePolicyFor(unit.hospital));
    if (conflicts.length) {
      return {
        ok: false,
        message: `Nothing was published. ${plural(conflicts.length, "shift")} no longer ${conflicts.length === 1 ? "fits" : "fit"}: change or remove ${conflicts.length === 1 ? "it" : "them"}, then publish again.`,
        conflicts,
      };
    }

    const won = await tx.schedulePlan.updateMany({
      where: { id: plan.id, status: "DRAFT" },
      data: { status: "PUBLISHED", publishedById: actorId, publishedAt: now },
    });
    if (won.count !== 1) throw new Rollback<PublishResult>({ ok: false, message: GONE, conflicts: [] });

    const period = planPeriodLabel(plan);
    const shifts = await createLiveShifts(tx, unit, actorId, people, drafts, {
      action: SCHEDULE_PUBLISHED_ACTION,
      details: (name) => `Scheduled ${name} in the ${unit.name} schedule for ${period}.`,
    });
    await tx.auditLog.create({
      data: {
        actorId,
        hospitalId: unit.hospitalId,
        action: "SCHEDULE_PUBLISHED",
        targetType: "Department",
        targetId: unit.id,
        metadata: { planId: plan.id, firstMonth: plan.firstMonth, lastMonth: plan.lastMonth, shifts },
      },
    });
    return {
      ok: true,
      message: `Published ${plural(shifts, "shift")} for ${period}.`,
      period: `${unit.name} schedule for ${period}`,
      notify: userIds.map((userId) => ({ userId, count: drafts.filter((d) => d.userId === userId).length })),
    };
  }, BULK);
  return outcome.ok ? outcome.value : outcome.result;
}

function findConflicts(
  drafts: { id: string; userId: string; date: string; templateId: string }[],
  people: Map<string, LoadedPerson>,
  unit: Unit,
  now: Date,
  policy: SchedulePolicy
): PersonDay[] {
  const byUser = new Map<string, ScheduleShift[]>();
  for (const d of drafts) {
    const shift = draftScheduleShift(d.id, d.date, unit.templates.get(d.templateId)!, unit);
    byUser.set(d.userId, [...(byUser.get(d.userId) ?? []), shift]);
  }
  return drafts.flatMap((d) => {
    const person = people.get(d.userId)!;
    const template = unit.templates.get(d.templateId)!;
    const message =
      person.notSchedulable ??
      blockMessages(
        evaluateDraftShift({ id: d.id, date: d.date, template, person, draft: byUser.get(d.userId)!, unit, now, policy })
      )[0];
    return message ? [{ userId: d.userId, name: person.name, date: d.date, code: template.code, message }] : [];
  });
}

/** Days in the range this person was scheduled here but called in sick or gave the shift away. */
async function givenUpDays(tx: Tx, departmentId: string, userId: string, from: string, to: string): Promise<Set<string>> {
  const shift = {
    departmentId,
    startsAt: { gte: hospitalInstant(from), lt: hospitalInstant(addDaysToKey(to, 1)) },
  };
  const startsAt = { select: { startsAt: true } } as const;
  const [sick, gave, traded] = await Promise.all([
    tx.sickCall.findMany({ where: { workerId: userId, shift }, select: { shift: startsAt } }),
    tx.shiftSwapRequest.findMany({
      where: { requesterId: userId, status: "APPROVED", giveShift: shift },
      select: { giveShift: startsAt },
    }),
    tx.shiftSwapRequest.findMany({
      where: { targetUserId: userId, status: "APPROVED", receiveShift: shift },
      select: { receiveShift: startsAt },
    }),
  ]);
  return new Set(
    [...sick.map((s) => s.shift), ...gave.map((s) => s.giveShift), ...traded.map((s) => s.receiveShift)].flatMap((s) =>
      s ? [hospitalDate(s.startsAt)] : []
    )
  );
}

export interface FillLiveInput {
  departmentId: string;
  userId: string;
  /** Day keys, both included. */
  from: string;
  to: string;
}

/**
 * Put a person on the LIVE schedule from their saved rotation, over a range of
 * days. Shifts they already have stay, and days they called in sick for or
 * gave away aren't handed back to them. A day the rules block is left out and
 * reported. Nobody is notified, the same as adding one shift on the unit
 * schedule. Months in the unit's open draft are refused: publishing it would
 * clash with every shift filled here.
 */
export async function fillLiveFromRotation(actorId: string, input: FillLiveInput, now = new Date()): Promise<FillResult> {
  const invalid = validateFillRange(input.from, input.to, hospitalDate(now));
  if (invalid) return { ok: false, message: invalid };
  const outcome = await guardedTransaction<FillResult, FillResult>(async (tx) => {
    await lockDepartment(tx, input.departmentId);
    const unit = await loadUnit(tx, input.departmentId);
    if (!unit) return { ok: false, message: "That unit no longer exists." };
    const open = await tx.schedulePlan.findFirst({ where: { departmentId: unit.id, status: "DRAFT" } });
    if (open && input.from.slice(0, 7) <= open.lastMonth && input.to.slice(0, 7) >= open.firstMonth) {
      return {
        ok: false,
        message: `${planPeriodLabel(open)} is being built as a draft in the schedule planner. Pick dates outside it, or add the rotation there.`,
      };
    }
    await lockSchedules(tx, [input.userId]);
    await lockActiveAccount(tx, input.userId);
    const people = await loadPeople(tx, unit, [input.userId], input.from, input.to, { otherDrafts: false });
    const person = people.get(input.userId);
    if (!person) return { ok: false, message: "That person no longer exists." };
    if (person.notSchedulable) return { ok: false, message: `${person.name} can't be scheduled: ${person.notSchedulable}.` };
    const rotation = await tx.staffRotation.findUnique({
      where: { departmentId_userId: { departmentId: unit.id, userId: input.userId } },
      include: { days: true },
    });
    if (!rotation) return { ok: false, message: `${person.name} doesn't have a rotation on this unit yet.` };

    const givenUp = await givenUpDays(tx, unit.id, input.userId, input.from, input.to);
    const dayKeys = dayKeysBetween(input.from, input.to);
    const { placed, skipped } = fillFromRotation({
      rotation,
      dayKeys: dayKeys.filter((d) => !givenUp.has(d)),
      templates: unit.templates,
      person,
      kept: [],
      unit,
      now,
      policy: schedulePolicyFor(unit.hospital),
    });
    const heldHere = new Set(person.shifts.filter((s) => s.departmentId === unit.id).map((s) => hospitalDate(s.startsAt)));
    const left: PersonDay[] = [
      ...skipped,
      ...Array.from(rotationShifts(rotation, dayKeys))
        .filter(([date]) => givenUp.has(date) && !heldHere.has(date))
        .map(([date, templateId]) => ({
          date,
          code: unit.templates.get(templateId)?.code ?? "",
          message: "Called in sick or gave this shift away",
        })),
    ]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((s) => ({ ...s, userId: input.userId, name: person.name }));
    await createLiveShifts(
      tx,
      unit,
      actorId,
      people,
      placed.map((p) => ({ ...p, userId: input.userId })),
      {
        action: ROTATION_FILLED_ACTION,
        details: (name) =>
          `Scheduled ${name} on the ${unit.name} unit schedule from their rotation, ${formatDayKey(input.from)} to ${formatDayKey(input.to)}.`,
      }
    );
    return {
      ok: true,
      message: placed.length
        ? `Added ${plural(placed.length, "shift")} for ${person.name}.`
        : `No shifts were added for ${person.name}.`,
      skipped: left,
    };
  }, BULK);
  return outcome.ok ? outcome.value : outcome.result;
}
