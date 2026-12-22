import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { hospitalDate } from "@/lib/timezone";
import { activeTemplates } from "@/lib/staffing/templates";
import { loadUnitDays, type UnitScheduleDays, type UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { monthDayKeys } from "@/lib/unit-schedule/month";
import { planMonths, suggestedFirstMonth } from "./period";
import type { RotationDay } from "./rotation";
import { planSpan, type PlanSpan } from "./span";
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
  /** The unit, its people, needs, availability and live shifts for the days on screen. */
  unit: UnitScheduleDays;
  rotations: PlannerRotation[];
  plan: { id: string; firstMonth: string; lastMonth: string; months: string[]; span: PlanSpan } | null;
  /** The draft's shifts for every month it covers. */
  draft: DraftShift[];
  suggestedMonth: string;
  lastPublished: { firstMonth: string; lastMonth: string } | null;
}

/** A draft without what a unit clerk may not see: anyone's availability, or their rotation. */
export interface DraftPreview {
  unit: UnitScheduleDays;
  plan: Omit<NonNullable<PlannerView["plan"]>, "id">;
  draft: DraftShift[];
}

/** The unit's draft for a read-only viewer, or null when there is none. */
export async function loadDraftPreview(
  departmentId: string,
  raw: { period?: string; month?: string } = {},
  now = new Date()
): Promise<DraftPreview | null> {
  const view = await loadPlanner(departmentId, raw, now);
  if (!view?.plan) return null;
  const { firstMonth, lastMonth, months, span } = view.plan;
  return { unit: { ...view.unit, availability: [] }, plan: { firstMonth, lastMonth, months, span }, draft: view.draft };
}

const rotationSelect = {
  userId: true,
  weeks: true,
  startsOn: true,
  version: true,
  days: { select: { dayIndex: true, templateId: true }, orderBy: { dayIndex: "asc" } },
} satisfies Prisma.StaffRotationSelect;

export async function loadPlanner(
  departmentId: string,
  /** Which days to show: `?period=` or `?month=`. */
  raw: { period?: string; month?: string } = {},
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
  const span = plan && planSpan(plan, raw, hospitalDate(now));

  const [unit, rotations, draft, active] = await Promise.all([
    loadUnitDays(departmentId, span?.dayKeys ?? monthDayKeys(suggestedMonth), now),
    db.staffRotation.findMany({
      where: { departmentId },
      select: rotationSelect,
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
  // days shown have a shift of theirs, so it can be seen and taken off.
  const shown = new Set([
    ...active.map((u) => u.id),
    ...draft.map((d) => d.userId),
    ...unit.shifts.flatMap((s) => (s.assignedWorkerId ? [s.assignedWorkerId] : [])),
  ]);
  return {
    unit: { ...unit, members: unit.members.filter((m) => shown.has(m.userId)) },
    rotations,
    plan: plan && span && { ...plan, months: planMonths(plan), span },
    draft,
    suggestedMonth,
    lastPublished,
  };
}

/** What the rotation editor needs when it is opened away from the planner. */
export interface RotationEditorData {
  rotation: PlannerRotation | null;
  others: { name: string; rotation: PlannerRotation }[];
  /** The unit's shift types, its usual pattern first. */
  templates: UnitScheduleTemplate[];
  today: string;
}

export async function loadRotationEditor(
  departmentId: string,
  userId: string,
  now = new Date()
): Promise<RotationEditorData | null> {
  const unit = await db.department.findUnique({
    where: { id: departmentId },
    select: {
      shiftPattern: true,
      shiftTemplates: {
        select: { id: true, pattern: true, code: true, label: true, startMinute: true, endMinute: true, sortOrder: true },
        orderBy: { sortOrder: "asc" },
      },
      rotations: { select: { ...rotationSelect, user: { select: { name: true } } }, orderBy: { user: { name: "asc" } } },
    },
  });
  if (!unit) return null;
  const all = unit.rotations.map(({ user, ...rotation }) => ({ name: user.name, rotation }));
  return {
    rotation: all.find((r) => r.rotation.userId === userId)?.rotation ?? null,
    others: all.filter((r) => r.rotation.userId !== userId),
    templates: [
      ...activeTemplates(unit.shiftTemplates, unit.shiftPattern),
      ...unit.shiftTemplates.filter((t) => t.pattern !== unit.shiftPattern),
    ],
    today: hospitalDate(now),
  };
}
