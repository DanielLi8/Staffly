/**
 * Needed vs scheduled: the running count under a unit schedule. PURE: no DB,
 * no clock.
 *
 * For each (shift template, counting role, hospital day) it pairs the target
 * (`effectiveTarget`: the date's override, else the weekly number) with what
 * the schedule actually has. One rule decides what "scheduled" means, here
 * and nowhere else:
 *
 * - `ASSIGNED` with an assignee counts as scheduled.
 * - `OPEN` counts as open: a posted gap, not a body on the floor.
 * - Every other status (`CLOSED`, `CANCELLED`, and any status added later,
 *   such as a sick call) counts as neither, so a slot someone can no longer
 *   work shows up as short instead of silently covered.
 *
 * A shift counts on the hospital day it STARTS (like targets, pay periods and
 * the schedule grids), under the active template it overlaps most - so a 12 h
 * Day 07-19 entered in an 8 h unit counts as that day's Day shift, and a Night
 * 23-07 as its Night. A shift that overlaps no active template is not counted.
 * The role is the shift's `roleNeeded` mapped through `staffingRoleOf`; a
 * shift for a role that isn't counted (MD, RT) is ignored.
 */
import type { StaffingRole } from "@prisma/client";
import { staffingRoleOf } from "@/lib/roles/staffing-role";
import { hospitalDate, hospitalMinutesOfDay } from "@/lib/timezone";
import { STAFFING_ROLES } from "./roles";
import { effectiveTarget, type TargetBook } from "./targets";
import { MINUTES_PER_DAY, templateDurationMinutes } from "./templates";

export interface NeedsShift {
  startsAt: Date;
  endsAt: Date;
  status: string;
  roleNeeded: string;
  assignedWorkerId: string | null;
}

export interface NeedsTemplate {
  id: string;
  code: string;
  label: string;
  startMinute: number;
  endMinute: number;
  sortOrder: number;
}

export type ShiftCountKind = "SCHEDULED" | "OPEN" | "NONE";

/** The one place a shift status turns into a count. */
export function shiftCountKind(shift: Pick<NeedsShift, "status" | "assignedWorkerId">): ShiftCountKind {
  if (shift.status === "ASSIGNED" && shift.assignedWorkerId) return "SCHEDULED";
  if (shift.status === "OPEN") return "OPEN";
  return "NONE";
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/**
 * The template a shift counts under: the one whose window (on the shift's
 * start day, or the evening before for a template that runs past midnight)
 * it overlaps by the most minutes; ties go to the earlier template in
 * `templates` order. Null when it overlaps none.
 */
export function templateForShift<T extends NeedsTemplate>(
  shift: Pick<NeedsShift, "startsAt" | "endsAt">,
  templates: readonly T[]
): T | null {
  const start = hospitalMinutesOfDay(shift.startsAt);
  const end = start + Math.max(0, Math.round((shift.endsAt.getTime() - shift.startsAt.getTime()) / 60_000));
  let best: T | null = null;
  let bestMinutes = 0;
  for (const t of templates) {
    const length = templateDurationMinutes(t.startMinute, t.endMinute);
    const minutes = Math.max(
      overlap(start, end, t.startMinute, t.startMinute + length),
      overlap(start, end, t.startMinute - MINUTES_PER_DAY, t.startMinute - MINUTES_PER_DAY + length)
    );
    if (minutes > bestMinutes) {
      best = t;
      bestMinutes = minutes;
    }
  }
  return best;
}

/**
 * Whether a shift is exactly this template's hours (start and end clock
 * times both match), so a grid can label it with the template's code.
 */
export function shiftMatchesTemplate(
  shift: Pick<NeedsShift, "startsAt" | "endsAt">,
  template: Pick<NeedsTemplate, "startMinute" | "endMinute">
): boolean {
  return (
    hospitalMinutesOfDay(shift.startsAt) === template.startMinute &&
    hospitalMinutesOfDay(shift.endsAt) === template.endMinute &&
    shift.endsAt.getTime() - shift.startsAt.getTime() < MINUTES_PER_DAY * 60_000
  );
}

export interface NeedCell {
  needed: number;
  /** The weekly number for that day of week (what `needed` is without an override). */
  usual: number;
  /** The date has its own number (`StaffingTargetOverride`). */
  overridden: boolean;
  /** The override row's count, or null when there is none (the STALE check for an edit). */
  overrideCount: number | null;
  scheduled: number;
  open: number;
}

export type NeedStatus = "SHORT" | "MET" | "OVER" | "NONE";

/** NONE = nobody needed and nobody scheduled, so there is nothing to show. */
export function needStatus(cell: Pick<NeedCell, "needed" | "scheduled">): NeedStatus {
  if (cell.needed === 0 && cell.scheduled === 0) return "NONE";
  if (cell.scheduled < cell.needed) return "SHORT";
  if (cell.scheduled > cell.needed) return "OVER";
  return "MET";
}

export interface NeedRow<T extends NeedsTemplate = NeedsTemplate> {
  template: T;
  role: StaffingRole;
  /** One cell per day key, in `dayKeys` order. */
  cells: Map<string, NeedCell>;
}

export function buildNeedRows<T extends NeedsTemplate>(input: {
  dayKeys: readonly string[];
  /** The department's ACTIVE templates (`activeTemplates`), in display order. */
  templates: readonly T[];
  roles: readonly StaffingRole[];
  book: TargetBook;
  shifts: readonly NeedsShift[];
}): NeedRow<T>[] {
  const { dayKeys, templates, roles, book } = input;
  const tally = new Map<string, { scheduled: number; open: number }>();
  const key = (templateId: string, role: StaffingRole, day: string) => `${templateId}|${role}|${day}`;

  for (const shift of input.shifts) {
    const kind = shiftCountKind(shift);
    if (kind === "NONE") continue;
    const role = staffingRoleOf(shift.roleNeeded);
    if (!role) continue;
    const template = templateForShift(shift, templates);
    if (!template) continue;
    const k = key(template.id, role, hospitalDate(shift.startsAt));
    const entry = tally.get(k) ?? { scheduled: 0, open: 0 };
    if (kind === "SCHEDULED") entry.scheduled++;
    else entry.open++;
    tally.set(k, entry);
  }

  return templates.flatMap((template) =>
    roles.map((role) => {
      const cells = new Map<string, NeedCell>();
      for (const day of dayKeys) {
        const target = effectiveTarget(book, template.id, day, role);
        const counted = tally.get(key(template.id, role, day));
        cells.set(day, {
          needed: target.count,
          usual: target.usual,
          overridden: target.source === "OVERRIDE",
          overrideCount: target.override?.count ?? null,
          scheduled: counted?.scheduled ?? 0,
          open: counted?.open ?? 0,
        });
      }
      return { template, role, cells };
    })
  );
}

/**
 * The roles worth a count row: RN and RPN always (the captain's running
 * count), plus any other counting role the unit actually uses - a target
 * above 0 or a shift in range for it.
 */
export function rolesToShow(
  rows: readonly Pick<NeedRow, "role" | "cells">[],
  always: readonly StaffingRole[] = ["RN", "RPN"]
): StaffingRole[] {
  const used = new Set<StaffingRole>(always);
  for (const row of rows) {
    for (const cell of Array.from(row.cells.values())) {
      if (cell.needed > 0 || cell.scheduled > 0 || cell.open > 0) {
        used.add(row.role);
        break;
      }
    }
  }
  return STAFFING_ROLES.filter((r) => used.has(r));
}
