import type { StaffingRole } from "@prisma/client";
import { buildNeedRows, type NeedRow } from "@/lib/staffing/needs";
import { STAFFING_ROLES } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates } from "@/lib/staffing/templates";
import type { UnitScheduleDays, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { templateWindow } from "./fill";
import type { DraftShift } from "./store";

/** Scheduled vs needed for the shown days, counting the draft on top of the live shifts. */
export function draftNeedRows(unit: UnitScheduleDays, draft: DraftShift[]): NeedRow<UnitScheduleTemplate>[] {
  const position = new Map(unit.members.map((m) => [m.userId, m.position ?? ""]));
  const templateById = new Map(unit.templates.map((t) => [t.id, t]));
  const shown = new Set(unit.dayKeys);
  const planned = draft.flatMap((d) => {
    const t = templateById.get(d.templateId);
    if (!t || !shown.has(d.date)) return [];
    return [{ ...templateWindow(d.date, t), status: "ASSIGNED", roleNeeded: position.get(d.userId) ?? "", assignedWorkerId: d.userId }];
  });
  return buildNeedRows({
    dayKeys: unit.dayKeys,
    templates: activeTemplates(unit.templates, unit.department.shiftPattern),
    roles: STAFFING_ROLES,
    book: buildTargetBook(unit.weekly, unit.overrides),
    shifts: [
      ...unit.shifts.map((s) => ({ ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) })),
      ...planned,
    ],
  });
}

/** How many shifts each role is still short on the days `counts` accepts; roles with enough are left out. */
export function shortByRole(needRows: NeedRow<UnitScheduleTemplate>[], counts: (day: string) => boolean): { role: StaffingRole; count: number }[] {
  return STAFFING_ROLES.map((role) => ({
    role,
    count: needRows
      .filter((r) => r.role === role)
      .flatMap((r) => Array.from(r.cells))
      .reduce((sum, [day, c]) => sum + (counts(day) ? Math.max(0, c.needed - c.scheduled) : 0), 0),
  })).filter((s) => s.count > 0);
}
