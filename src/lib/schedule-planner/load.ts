import { db } from "@/lib/db";
import { hospitalDate } from "@/lib/timezone";
import { loadUnitSchedule, type UnitScheduleView } from "@/lib/unit-schedule/load";
import { planMonths, suggestedFirstMonth } from "./period";
import type { RotationDay } from "./rotation";
import type { DraftShift } from "./store";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

/**
 * Everything the planner page (`/admin/departments/[id]/planner`) renders, as
 * plain serializable data. The caller checks access to the unit first.
 */

export interface PlannerRotation {
  userId: string;
  weeks: number;
  startsOn: string;
  version: number;
  days: RotationDay[];
}

export interface PlannerView {
  /** The unit, its people, needs, availability and live shifts for `unit.month`. */
  unit: UnitScheduleView;
  rotations: PlannerRotation[];
  plan: { id: string; firstMonth: string; lastMonth: string; months: string[] } | null;
  /** The draft's shifts for every month it covers. */
  draft: DraftShift[];
  suggestedMonth: string;
  lastPublished: { firstMonth: string; lastMonth: string } | null;
}

/** A draft without what a unit clerk may not see: anyone's availability, or their rotation. */
export interface DraftPreview {
  unit: UnitScheduleView;
  months: string[];
  draft: DraftShift[];
}

/** The unit's draft for a read-only viewer, or null when there is none. */
export async function loadDraftPreview(
  departmentId: string,
  rawMonth: string | undefined,
  now = new Date()
): Promise<DraftPreview | null> {
  const view = await loadPlanner(departmentId, rawMonth, now);
  if (!view?.plan) return null;
  return { unit: { ...view.unit, availability: [] }, months: view.plan.months, draft: view.draft };
}

export async function loadPlanner(
  departmentId: string,
  rawMonth: string | undefined,
  now = new Date()
): Promise<PlannerView | null> {
  const [plan, lastPublished] = await Promise.all([
    db.schedulePlan.findFirst({
      where: { departmentId, status: "DRAFT" },
      select: { id: true, firstMonth: true, lastMonth: true },
    }),
    db.schedulePlan.findFirst({
      where: { departmentId, status: "PUBLISHED" },
      orderBy: { lastMonth: "desc" },
      select: { firstMonth: true, lastMonth: true },
    }),
  ]);
  const suggestedMonth = suggestedFirstMonth(hospitalDate(now), lastPublished?.lastMonth ?? null);
  const months = plan ? planMonths(plan) : [];
  const month = rawMonth && months.includes(rawMonth) ? rawMonth : (months[0] ?? suggestedMonth);

  const [unit, rotations, draft, active] = await Promise.all([
    loadUnitSchedule(departmentId, month, now),
    db.staffRotation.findMany({
      where: { departmentId },
      select: {
        userId: true,
        weeks: true,
        startsOn: true,
        version: true,
        days: { select: { dayIndex: true, templateId: true }, orderBy: { dayIndex: "asc" } },
      },
    }),
    plan
      ? db.plannedShift.findMany({
          where: { planId: plan.id },
          select: { id: true, userId: true, date: true, templateId: true, fromRotation: true },
        })
      : [],
    db.user.findMany({
      where: { role: { in: ROSTER_ROLES }, deactivatedAt: null, departmentMemberships: { some: { departmentId } } },
      select: { id: true },
    }),
  ]);
  if (!unit) return null;

  // Someone who can't be scheduled still gets a row while the draft or the
  // month has a shift of theirs, so it can be seen and taken off.
  const shown = new Set([
    ...active.map((u) => u.id),
    ...draft.map((d) => d.userId),
    ...unit.shifts.flatMap((s) => (s.assignedWorkerId ? [s.assignedWorkerId] : [])),
  ]);
  return {
    unit: { ...unit, members: unit.members.filter((m) => shown.has(m.userId)) },
    rotations,
    plan: plan && { ...plan, months },
    draft,
    suggestedMonth,
    lastPublished,
  };
}
