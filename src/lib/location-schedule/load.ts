import { db } from "@/lib/db";
import {
  canViewLocationSchedule,
  locationScheduleOpenShiftWhere,
  locationScheduleShiftWhere,
  type Actor,
} from "@/lib/authz";
import { hospitalDate } from "@/lib/timezone";
import { STAFFING_ROLES } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates } from "@/lib/staffing/templates";
import { buildNeedRows, rolesToShow, type NeedRow, type NeedsTemplate } from "@/lib/staffing/needs";
import { buildLocationScheduleGrid, openShiftsByDay, type GridShift, type LocationScheduleRow } from "./grid";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

export interface LocationScheduleNeeds {
  /** The department's active shift templates, in display order. */
  templates: NeedsTemplate[];
  /** One row per template x shown role (RN, RPN, plus aides when used), cells keyed by hospital day. */
  rows: NeedRow[];
}

export interface LoadLocationScheduleResult {
  department: { id: string; name: string; code: string; iconKey: string; wing: string | null };
  rows: LocationScheduleRow[];
  /** Posted, unfilled shifts by hospital day - the grid's visible gaps. */
  openByDay: Map<string, GridShift[]>;
  /** Needed vs scheduled under the grid; null for a department with no shift templates. */
  needs: LocationScheduleNeeds | null;
  /** Today's hospital day key, for highlighting its column. */
  today: string;
}

const SHIFT_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  unit: true,
  roleNeeded: true,
  status: true,
  assignedWorkerId: true,
} as const;

/**
 * The ONE loader for the Location Schedule: gates on {@link canViewLocationSchedule}
 * and fails closed (returns `null` - callers must 404) before running any
 * query, then loads the roster, the assigned and open shifts in range and the
 * department's staffing targets, and builds the rows (pure
 * {@link buildLocationScheduleGrid}) and the needed-vs-scheduled counts (pure
 * `buildNeedRows`, the same rule as the unit schedule entry grid).
 *
 * `staffMemberDepartmentIds` are the actor's own units (see
 * `resolveStaffDepartmentIds`); only an ADMIN can leave it out.
 */
export async function loadLocationSchedule(
  actor: Actor,
  departmentId: string,
  range: { gte: Date; lt: Date },
  days: Date[],
  staffMemberDepartmentIds: string[] = [],
  now = new Date()
): Promise<LoadLocationScheduleResult | null> {
  if (!canViewLocationSchedule(actor, departmentId, staffMemberDepartmentIds)) return null;

  const department = await db.department.findUnique({
    where: { id: departmentId },
    select: { id: true, name: true, code: true, iconKey: true, wing: true, shiftPattern: true },
  });
  if (!department) return null;

  const dayKeys = days.map((d) => hospitalDate(d));
  const [roster, shifts, openShifts, templates, weekly, overrides] = await Promise.all([
    db.departmentMembership.findMany({
      // A manager or unit clerk is a member for access, not on the roster.
      where: { departmentId, user: { role: { in: ROSTER_ROLES } } },
      include: { user: { select: { id: true, name: true, position: true, image: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    db.shift.findMany({
      where: locationScheduleShiftWhere(departmentId, range),
      select: SHIFT_SELECT,
      orderBy: { startsAt: "asc" },
    }),
    db.shift.findMany({
      where: locationScheduleOpenShiftWhere(departmentId, range),
      select: SHIFT_SELECT,
      orderBy: { startsAt: "asc" },
    }),
    db.shiftTemplate.findMany({
      where: { departmentId },
      select: { id: true, pattern: true, code: true, label: true, startMinute: true, endMinute: true, sortOrder: true },
    }),
    db.staffingTarget.findMany({
      where: { template: { departmentId } },
      select: { templateId: true, dayOfWeek: true, role: true, count: true },
    }),
    db.staffingTargetOverride.findMany({
      where: { template: { departmentId }, date: { in: dayKeys } },
      select: { templateId: true, date: true, role: true, count: true },
    }),
  ]);

  const rosterMembers = roster.map((m) => ({
    userId: m.user.id,
    name: m.user.name,
    position: m.user.position,
    image: m.user.image,
    title: m.title,
  }));

  const active = activeTemplates(templates, department.shiftPattern);
  let needs: LocationScheduleNeeds | null = null;
  if (active.length > 0) {
    const all = buildNeedRows({
      dayKeys,
      templates: active,
      roles: STAFFING_ROLES,
      book: buildTargetBook(weekly, overrides),
      shifts: [...shifts, ...openShifts],
    });
    const roles = rolesToShow(all);
    needs = { templates: active, rows: all.filter((r) => roles.includes(r.role)) };
  }

  return {
    department: {
      id: department.id,
      name: department.name,
      code: department.code,
      iconKey: department.iconKey,
      wing: department.wing,
    },
    rows: buildLocationScheduleGrid(rosterMembers, shifts, days),
    openByDay: openShiftsByDay(openShifts, days),
    needs,
    today: hospitalDate(now),
  };
}
