/**
 * The unit schedule entry grid's rows and cells. PURE: no DB, no clock.
 *
 * Nurses go down the side (grouped RN, RPN, aides, then anyone else, by name
 * within a group), the month's days go across, and each cell holds that
 * person's shifts starting that hospital day.
 */
import type { StaffingRole } from "@prisma/client";
import { staffingRoleOf } from "@/lib/roles/staffing-role";
import { hospitalDate, hospitalTime } from "@/lib/timezone";
import { STAFFING_ROLES } from "@/lib/staffing/roles";
import { shiftMatchesTemplate, type NeedsTemplate } from "@/lib/staffing/needs";

export interface UnitMember {
  userId: string;
  name: string;
  position: string | null;
  /** The roster label (`DepartmentMembership.title`). */
  title: string;
  isTeamLead: boolean;
}

export interface UnitShift {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  roleNeeded: string;
  assignedWorkerId: string | null;
  version: number;
}

export interface UnitRow<M extends UnitMember = UnitMember> {
  member: M;
  role: StaffingRole | null;
}

const ROLE_ORDER = new Map<StaffingRole | null, number>(STAFFING_ROLES.map((r, i) => [r, i]));

/** Members as grid rows: RN, RPN, aides, then uncounted positions; by name within each. */
export function buildUnitRows<M extends UnitMember>(members: readonly M[]): UnitRow<M>[] {
  return members
    .map((member) => ({ member, role: staffingRoleOf(member.position) }))
    .sort(
      (a, b) =>
        (ROLE_ORDER.get(a.role) ?? STAFFING_ROLES.length) - (ROLE_ORDER.get(b.role) ?? STAFFING_ROLES.length) ||
        a.member.name.localeCompare(b.member.name)
    );
}

/** `userId -> dayKey -> shifts` (each list by start time), for the assigned shifts only. */
export function shiftsByMemberDay<S extends UnitShift>(shifts: readonly S[]): Map<string, Map<string, S[]>> {
  const out = new Map<string, Map<string, S[]>>();
  const sorted = [...shifts].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  for (const shift of sorted) {
    if (!shift.assignedWorkerId) continue;
    const byDay = out.get(shift.assignedWorkerId) ?? new Map<string, S[]>();
    const day = hospitalDate(shift.startsAt);
    byDay.set(day, [...(byDay.get(day) ?? []), shift]);
    out.set(shift.assignedWorkerId, byDay);
  }
  return out;
}

/**
 * What a cell shows for a shift: the code of the template whose hours it is
 * exactly ("D", "N12"), otherwise its hours ("07-11", or "07:30-11" off the
 * hour) so an odd shift is still readable at a glance.
 */
export function shiftCode(
  shift: Pick<UnitShift, "startsAt" | "endsAt">,
  templates: readonly (Pick<NeedsTemplate, "startMinute" | "endMinute"> & {
    code: string;
  })[]
): { code: string; templateMatch: boolean } {
  const match = templates.find((t) => shiftMatchesTemplate(shift, t));
  if (match) return { code: match.code, templateMatch: true };
  const short = (d: Date) => {
    const t = hospitalTime(d, false);
    return t.endsWith(":00") ? t.slice(0, 2) : t;
  };
  return {
    code: `${short(shift.startsAt)}-${short(shift.endsAt)}`,
    templateMatch: false,
  };
}
