/**
 * Writes for the unit schedule entry grid: put a person on a shift straight
 * from the grid (no callout), or take a shift back off it.
 *
 * Placing runs the shared schedule rule checker (`evaluateAssignment`) in the
 * `PLANNING` context - entering a schedule is initial assignment, so overlap,
 * short rest, back-to-back doubles and overtime are all blocked, and a 7th day
 * in a row needs a reason. The check and the insert happen in one transaction
 * that first takes the person's schedule lock and `User` row, so two admins placing the same
 * nurse at once are serialized: the second one's check sees the first one's
 * shift and is refused (with who entered it), instead of both landing.
 *
 * Removing is a conditional `ASSIGNED -> CANCELLED` write on the version the
 * grid rendered, bumping `Shift.version`; a loser is told what happened via
 * `describeShiftConflict`.
 *
 * Results are typed, never thrown (AGENTS.md "Server-action validation").
 * Nobody is notified: this is the schedule being drafted, not a callout.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { describeShiftConflict } from "@/lib/shifts/conflict";
import { evaluateAssignment, schedulePolicyFor, type ScheduleIssue } from "@/lib/schedule-rules";
import { lockSchedules } from "@/lib/shifts/workload";
import { addDaysToKey, hospitalDate, hospitalInstant } from "@/lib/timezone";
import { formatDayKey } from "@/lib/staffing/audit";
import { endsNextDay, formatTemplateRange, MINUTES_PER_DAY, templateDisplayName } from "@/lib/staffing/templates";
import { isDayKey } from "@/lib/staffing/targets";
import { isRosterRole } from "@/lib/roles/access-role";

/** `ShiftActivity.action` for a shift entered from the unit schedule grid. */
export const UNIT_SCHEDULE_ENTERED_ACTION = "UNIT_SCHEDULE_ENTERED";
/** `ShiftActivity.action` for a shift taken off the unit schedule grid (also a cancel). */
export const UNIT_SCHEDULE_REMOVED_ACTION = "SHIFT_CANCELLED";

/** How far either side of a new shift the person's other shifts are read: a pay period plus the 7-day streak. */
const CONTEXT_DAYS = 21;

export const MAX_REASON_LENGTH = 200;

export interface PlacedShift {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  roleNeeded: string;
  assignedWorkerId: string | null;
  version: number;
}

export type PlaceFailureReason = "NOT_FOUND" | "NOT_MEMBER" | "INVALID" | "BLOCKED" | "NEEDS_REASON";

export type PlaceResult =
  | { ok: true; shift: PlacedShift; message: string; headsUp: string[] }
  | {
      ok: false;
      reason: PlaceFailureReason;
      message: string;
      issues: string[];
    };

export type RemoveResult = { ok: true; message: string } | { ok: false; message: string };

export interface PlaceInput {
  departmentId: string;
  userId: string;
  /** Hospital day key the shift starts on. */
  date: string;
  templateId: string;
  /** Required when the checker says NEEDS_REASON (e.g. a 7th day in a row). */
  reason: string | null;
}

function fail(reason: PlaceFailureReason, message: string, issues: string[] = []): PlaceResult {
  return { ok: false, reason, message, issues };
}

type Tx = Prisma.TransactionClient;

/** Serialize every placement for one person (the check reads their shifts, the insert adds one). */
async function lockPerson(tx: Tx, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  return rows.length === 1;
}

/**
 * Turn checker issues into sentences, naming who entered a conflicting shift
 * when it was someone else - the admin who lost a race sees who won it.
 */
async function issueLines(tx: Tx, issues: ScheduleIssue[], actorId: string): Promise<string[]> {
  const relatedIds = Array.from(new Set(issues.flatMap((i) => (i.relatedShiftId ? [i.relatedShiftId] : []))));
  const related = relatedIds.length
    ? await tx.shift.findMany({
        where: { id: { in: relatedIds } },
        select: {
          id: true,
          createdById: true,
          createdBy: { select: { name: true } },
        },
      })
    : [];
  const enteredBy = new Map(
    related.filter((s) => s.createdById !== actorId).map((s) => [s.id, s.createdBy.name] as const)
  );
  return issues.map((i) => {
    const who = i.relatedShiftId ? enteredBy.get(i.relatedShiftId) : undefined;
    return who ? `${i.message} (entered by ${who})` : i.message;
  });
}

export async function placeUnitShift(actorId: string, input: PlaceInput, now = new Date()): Promise<PlaceResult> {
  if (!isDayKey(input.date)) return fail("INVALID", "Pick a valid date.");
  const reason = input.reason?.trim() ? input.reason.trim().slice(0, MAX_REASON_LENGTH) : null;

  const outcome = await guardedTransaction<PlaceResult, PlaceResult>(async (tx) => {
    const template = await tx.shiftTemplate.findFirst({
      where: { id: input.templateId, departmentId: input.departmentId },
      include: {
        department: {
          select: {
            id: true,
            name: true,
            code: true,
            unitLabel: true,
            location: true,
            hospitalId: true,
            hospital: { select: { name: true, minRestHours: true } },
          },
        },
      },
    });
    if (!template) return fail("NOT_FOUND", "That shift type no longer exists for this unit. Reload the page.");
    const department = template.department;

    // The lock every other schedule writer takes (award, swap approval), so
    // their rest-and-hours check and this one never miss each other.
    await lockSchedules(tx, [input.userId]);
    if (!(await lockPerson(tx, input.userId))) return fail("NOT_FOUND", "That person no longer exists.");
    const person = await tx.user.findUniqueOrThrow({
      where: { id: input.userId },
      select: {
        id: true,
        name: true,
        role: true,
        position: true,
        deactivatedAt: true,
        departmentMemberships: { select: { departmentId: true } },
      },
    });
    // Read under the row lock, so a placement racing their deactivation is
    // either reopened by it or refused here.
    if (person.deactivatedAt) {
      return fail("NOT_MEMBER", `${person.name}'s account is deactivated, so they can't be scheduled.`);
    }
    const departmentIds = person.departmentMemberships.map((m) => m.departmentId);
    if (!isRosterRole(person.role) || !departmentIds.includes(department.id)) {
      return fail("NOT_MEMBER", `${person.name} isn't on the ${department.name} roster.`);
    }

    const startsAt = hospitalInstant(input.date, template.startMinute);
    const endsAt = hospitalInstant(
      input.date,
      template.endMinute + (endsNextDay(template.startMinute, template.endMinute) ? MINUTES_PER_DAY : 0)
    );
    const roleNeeded = person.position?.trim() ?? "";

    const windowFrom = hospitalInstant(addDaysToKey(input.date, -CONTEXT_DAYS));
    const windowTo = hospitalInstant(addDaysToKey(input.date, CONTEXT_DAYS + 1));
    const [theirShifts, availability] = await Promise.all([
      tx.shift.findMany({
        where: {
          assignedWorkerId: person.id,
          status: { not: "CANCELLED" },
          startsAt: { lt: windowTo },
          endsAt: { gt: windowFrom },
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          status: true,
          departmentId: true,
          department: { select: { name: true } },
        },
      }),
      tx.availability.findMany({
        where: {
          userId: person.id,
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { startsAt: true, endsAt: true, status: true },
      }),
    ]);

    const evaluation = evaluateAssignment({
      shift: {
        startsAt,
        endsAt,
        roleNeeded: roleNeeded || "an unrecorded position",
        status: "OPEN",
        departmentId: department.id,
        departmentName: department.name,
      },
      person: {
        position: person.position,
        departmentIds,
        shifts: theirShifts.map((s) => ({
          id: s.id,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          status: s.status,
          departmentId: s.departmentId,
          departmentName: s.department.name,
        })),
        availability,
        timeOff: [],
      },
      now,
      context: "PLANNING",
      policy: schedulePolicyFor(department.hospital),
    });

    const shiftName = `${templateDisplayName(template)} ${formatTemplateRange(template)}`;
    const when = formatDayKey(input.date);
    if (evaluation.blocked) {
      const lines = await issueLines(
        tx,
        evaluation.issues.filter((i) => i.severity === "BLOCK"),
        actorId
      );
      return fail("BLOCKED", `Can't put ${person.name} on ${shiftName} on ${when}: ${lines[0]}.`, lines);
    }
    if (evaluation.needsReason && !reason) {
      const lines = await issueLines(
        tx,
        evaluation.issues.filter((i) => i.severity === "NEEDS_REASON"),
        actorId
      );
      return fail("NEEDS_REASON", `Give a reason to put ${person.name} on ${shiftName} on ${when}.`, lines);
    }

    const shift = await tx.shift.create({
      data: {
        title: `${department.name} (${department.code}) - ${roleNeeded}`,
        unit: department.unitLabel ?? department.code,
        departmentId: department.id,
        roleNeeded,
        location: department.location ?? department.hospital?.name ?? department.name,
        startsAt,
        endsAt,
        status: "ASSIGNED",
        assignedWorkerId: person.id,
        createdById: actorId,
        hospitalId: department.hospitalId,
        notes: reason ? `Scheduled with a reason: ${reason}` : null,
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        roleNeeded: true,
        assignedWorkerId: true,
        version: true,
      },
    });
    await tx.shiftActivity.create({
      data: {
        shiftId: shift.id,
        actorId,
        action: UNIT_SCHEDULE_ENTERED_ACTION,
        details: `Scheduled ${person.name} from the ${department.name} unit schedule${reason ? `. Reason: ${reason}` : ""}.`,
      },
    });

    const headsUp = evaluation.issues.filter((i) => i.severity !== "BLOCK").map((i) => i.message);
    const result: PlaceResult = {
      ok: true,
      shift: {
        ...shift,
        startsAt: shift.startsAt.toISOString(),
        endsAt: shift.endsAt.toISOString(),
      },
      message: `${person.name}: ${template.label} on ${when}.`,
      headsUp,
    };
    return result;
  });

  if (!outcome.ok) return outcome.result;
  return outcome.value;
}

export async function removeUnitShift(
  actorId: string,
  input: { departmentId: string; shiftId: string; version: number },
  now = new Date()
): Promise<RemoveResult> {
  const outcome = await guardedTransaction<{ name: string; startsAt: Date }, "STALE">(async (tx) => {
    const won = await tx.shift.updateMany({
      where: {
        id: input.shiftId,
        departmentId: input.departmentId,
        version: input.version,
        status: "ASSIGNED",
        startsAt: { gt: now },
      },
      data: { status: "CANCELLED", version: { increment: 1 } },
    });
    if (won.count !== 1) throw new Rollback("STALE");
    const shift = await tx.shift.findUniqueOrThrow({
      where: { id: input.shiftId },
      select: {
        startsAt: true,
        assignedWorker: { select: { name: true } },
        department: { select: { name: true } },
      },
    });
    await tx.shiftActivity.create({
      data: {
        shiftId: input.shiftId,
        actorId,
        action: UNIT_SCHEDULE_REMOVED_ACTION,
        details: `Removed from the ${shift.department.name} unit schedule.`,
      },
    });
    // A callout that filled this shift is over either way; never let one keep running on a cancelled shift.
    await tx.calloutCampaign.updateMany({
      where: { shiftId: input.shiftId, status: { in: ["RUNNING", "PAUSED"] } },
      data: { status: "CANCELLED", endedAt: now },
    });
    return {
      name: shift.assignedWorker?.name ?? "Shift",
      startsAt: shift.startsAt,
    };
  });

  if (outcome.ok) {
    return {
      ok: true,
      message: `Removed ${outcome.value.name} from ${formatDayKey(hospitalDate(outcome.value.startsAt))}.`,
    };
  }
  const current = await db.shift.findUnique({
    where: { id: input.shiftId },
    select: { version: true, status: true, startsAt: true, departmentId: true },
  });
  if (!current || current.departmentId !== input.departmentId)
    return { ok: false, message: "That shift no longer exists." };
  if (current.version === input.version && current.status === "ASSIGNED" && current.startsAt <= now) {
    return {
      ok: false,
      message: "That shift has already started, so it can't be taken off the schedule here.",
    };
  }
  return {
    ok: false,
    message: `${await describeShiftConflict(input.shiftId)} The grid now shows the latest.`,
  };
}
