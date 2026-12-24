import { db } from "@/lib/db";
import { isAutomaticCalloutActivity } from "@/lib/callout/conflict";
import { callOutcome, PHONE_CALL_ACTION } from "@/lib/phone-calls/calls";
import { SCHEDULE_PUBLISHED_ACTION } from "@/lib/schedule-planner/store";
import { activityLabel } from "@/lib/shifts/activity-label";
import { addDaysToKey, hospitalInstant, hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";
import { formatShiftRange } from "@/lib/utils";
import { auditDepartmentId, describeAudit } from "./audit";
import { buildDailyLog, contactedBySteps, daySummary, kindOfActivity, type LogEntry, type RawEntry } from "./entries";
import type { DailyLogFilters } from "./filters";

/**
 * Everything done on one hospital day, by whom and in what order. Server-only
 * and unscoped: callers must be ADMIN.
 *
 * A callout step the app took by itself is kept under a person filter, since
 * its row names the scheduler whose callout it is, and is shown as automatic.
 */

const shiftSelect = {
  id: true,
  startsAt: true,
  endsAt: true,
  roleNeeded: true,
  department: { select: { name: true } },
} as const;

const shiftLabel = (s: { startsAt: Date; endsAt: Date; roleNeeded: string; department: { name: string } }) =>
  `${s.department.name}, ${s.roleNeeded}, ${hospitalWeekday(s.startsAt)}, ${hospitalMonthDay(s.startsAt)}, ${formatShiftRange(s.startsAt, s.endsAt)}`;

/** Entered shift by shift, often dozens at a time. */
const BULK_TITLE: Record<string, (count: number) => string> = {
  UNIT_SCHEDULE_ENTERED: (n) => `${n} shifts scheduled from the unit schedule`,
  ROTATION_FILLED: (n) => `${n} shifts scheduled from rotations`,
  SHIFT_CANCELLED: (n) => `${n} shifts cancelled`,
  SHIFT_REOPENED: (n) => `${n} shifts reopened`,
};

export interface DailyLog {
  entries: LogEntry[];
  summary: string | null;
}

export async function loadDailyLog({ day, personId, departmentId }: DailyLogFilters): Promise<DailyLog> {
  const during = { gte: hospitalInstant(day), lt: hospitalInstant(addDaysToKey(day, 1)) };
  const inUnit = departmentId ? { departmentId } : {};
  const by = personId || undefined;

  const [activities, attempts, calls, denied, audit] = await Promise.all([
    db.shiftActivity.findMany({
      where: {
        createdAt: during,
        actorId: by,
        shift: inUnit,
        // Calls have their own rows, and publishing a schedule is one audit row
        // rather than one line per shift.
        action: { notIn: [PHONE_CALL_ACTION, SCHEDULE_PUBLISHED_ACTION] },
      },
      include: { actor: { select: { name: true } }, shift: { select: shiftSelect } },
    }),
    db.outreachAttempt.findMany({
      where: {
        createdAt: during,
        shift: inUnit,
        // A text nobody could send isn't a contact (see call-history/contacts.ts).
        NOT: { OR: [{ status: "FAILED" }, { status: "QUEUED", providerMessageId: null }] },
      },
      select: { shiftId: true, tier: true, createdAt: true, userId: true, user: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.phoneCall.findMany({
      where: {
        calledAt: during,
        recordedById: by,
        ...(departmentId
          ? {
              OR: [
                { shift: { departmentId } },
                { shiftId: null, staff: { departmentMemberships: { some: { departmentId } } } },
              ],
            }
          : {}),
      },
      include: { staff: { select: { name: true } }, recordedBy: { select: { name: true } }, shift: { select: shiftSelect } },
    }),
    // An approved swap writes shift activity; a denied one is only on the request.
    db.shiftSwapRequest.findMany({
      where: { status: "DENIED", approvedAt: during, approvedById: by, giveShift: inUnit },
      include: {
        requester: { select: { name: true } },
        targetUser: { select: { name: true } },
        approvedBy: { select: { name: true } },
        giveShift: { select: shiftSelect },
      },
    }),
    db.auditLog.findMany({ where: { createdAt: during, actorId: by } }),
  ]);

  const audited = audit
    .map((row) => ({ row, departmentId: auditDepartmentId(row) }))
    .filter((a) => !departmentId || a.departmentId === departmentId);
  const [people, departments] = await Promise.all([
    db.user.findMany({
      where: {
        id: {
          in: audited.flatMap(({ row }) => [row.actorId, ...(row.targetType === "User" ? [row.targetId] : [])]),
        },
      },
      select: { id: true, name: true },
    }),
    db.department.findMany({
      where: { id: { in: audited.flatMap((a) => a.departmentId ?? []) } },
      select: { id: true, name: true },
    }),
  ]);
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const departmentName = new Map(departments.map((d) => [d.id, d.name]));

  const contacted = contactedBySteps(
    activities.map((a) => ({ id: a.id, shiftId: a.shiftId, action: a.action, at: a.createdAt })),
    attempts.map((a) => ({ shiftId: a.shiftId, tier: a.tier, name: a.user.name, at: a.createdAt }))
  );

  const raw: RawEntry[] = [
    ...activities.map((a): RawEntry => {
      const bulkTitle = BULK_TITLE[a.action];
      return {
        id: a.id,
        at: a.createdAt,
        kind: kindOfActivity(a.action),
        title: activityLabel(a.action),
        details: a.details,
        actorName: isAutomaticCalloutActivity(a) ? null : a.actor.name,
        shift: { id: a.shift.id, label: shiftLabel(a.shift) },
        contacted: contacted.get(a.id) ?? [],
        steps: [],
        bulk: bulkTitle ? { key: `${a.action}:${a.actorId}`, title: bulkTitle } : null,
      };
    }),
    ...calls.map(
      (c): RawEntry => ({
        id: c.id,
        at: c.calledAt,
        kind: "call",
        title: `Called ${c.staff.name}`,
        details: callOutcome(c),
        actorName: c.recordedBy.name,
        shift: c.shift && { id: c.shift.id, label: shiftLabel(c.shift) },
        contacted: [],
        steps: [],
        bulk: null,
      })
    ),
    ...denied.map(
      (s): RawEntry => ({
        id: s.id,
        at: s.approvedAt!,
        kind: "swap",
        title: s.kind === "SWAP" ? "Shift swap denied" : "Shift giveaway denied",
        details: `${s.requester.name} and ${s.targetUser.name}.${s.denialReason ? ` Reason: ${s.denialReason}` : ""}`,
        actorName: s.approvedBy?.name ?? null,
        shift: { id: s.giveShift.id, label: shiftLabel(s.giveShift) },
        contacted: [],
        steps: [],
        bulk: null,
      })
    ),
    ...audited.map(({ row, departmentId: unitId }): RawEntry => {
      const unit = unitId ? (departmentName.get(unitId) ?? null) : null;
      const target = row.targetType === "User" ? (personName.get(row.targetId) ?? null) : unit;
      return {
        id: row.id,
        at: row.createdAt,
        ...describeAudit(row, { target, department: unit }),
        actorName: personName.get(row.actorId) ?? "Someone",
        shift: null,
        contacted: [],
        steps: [],
        bulk:
          row.action === "STAFF_SENIORITY_UPLOADED"
            ? { key: `${row.action}:${row.actorId}`, title: (n) => `Seniority hours updated for ${n} people` }
            : null,
      };
    }),
  ];

  // Under a person filter, only the people their own callouts messaged.
  const ownShifts = new Set(activities.filter((a) => a.action.startsWith("CALLOUT_")).map((a) => a.shiftId));
  const messaged = new Set(attempts.filter((a) => !personId || ownShifts.has(a.shiftId)).map((a) => a.userId));
  const count = (action: string) => activities.filter((a) => a.action === action).length;
  return {
    entries: buildDailyLog(raw),
    summary: daySummary({
      calls: calls.length,
      messaged: messaged.size,
      posted: count("SHIFT_CREATED"),
      assigned: count("WORKER_ASSIGNED"),
    }),
  };
}
