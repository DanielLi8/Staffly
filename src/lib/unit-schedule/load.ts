import type { AvailabilityStatus, DayOfWeek, ShiftPattern, StaffingRole } from "@prisma/client";
import { db } from "@/lib/db";
import { addDaysToKey, hospitalDate, hospitalInstant } from "@/lib/timezone";
import { TEMPLATE_PRESETS } from "@/lib/staffing/templates";
import { paidHours } from "@/lib/schedule-rules/hours";
import { monthDayKeys } from "./month";
import { ROSTER_ROLES } from "@/lib/roles/access-role";
import { periodDayKeys } from "./period";

/**
 * Everything a unit schedule grid renders for a run of days (a pay period on
 * `/admin/departments/[id]/schedule`, a month in the planner), as plain serializable data (instants are ISO
 * strings) for the client grid. The page checks who may open it: an ADMIN, or a
 * MANAGER of the unit.
 */

export interface UnitScheduleTemplate {
  id: string;
  pattern: ShiftPattern;
  code: string;
  label: string;
  startMinute: number;
  endMinute: number;
  sortOrder: number;
}

export interface UnitScheduleMember {
  userId: string;
  name: string;
  position: string | null;
  title: string;
  isTeamLead: boolean;
  /** False for someone who works a shift here but isn't on the unit's roster (a float). */
  onRoster: boolean;
}

export interface UnitScheduleShiftDTO {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  roleNeeded: string;
  assignedWorkerId: string | null;
  version: number;
}

export interface UnitScheduleAvailabilityDTO {
  userId: string;
  startsAt: string;
  endsAt: string;
  status: AvailabilityStatus;
}

/** One unit over any run of consecutive hospital days. */
export interface UnitScheduleDays {
  department: {
    id: string;
    name: string;
    code: string;
    iconKey: string;
    unitLabel: string | null;
    shiftPattern: ShiftPattern;
  };
  dayKeys: string[];
  today: string;
  templates: UnitScheduleTemplate[];
  weekly: {
    templateId: string;
    dayOfWeek: DayOfWeek;
    role: StaffingRole;
    count: number;
  }[];
  overrides: {
    templateId: string;
    date: string;
    role: StaffingRole;
    count: number;
  }[];
  members: UnitScheduleMember[];
  shifts: UnitScheduleShiftDTO[];
  /** What the people on the grid declared for these days (any department). */
  availability: UnitScheduleAvailabilityDTO[];
}

/** One whole month of a unit. */
export interface UnitScheduleView extends UnitScheduleDays {
  month: string;
}

/** One pay period of a unit, with what its people work elsewhere in it. */
export interface UnitPeriodView extends UnitScheduleDays {
  /** First day of the period (`yyyy-MM-dd`). */
  periodStart: string;
  /** `userId -> paid hours` on other units' shifts starting in the period. Left out when 0. */
  hoursElsewhere: Record<string, number>;
}

/**
 * A department created after the templates migration has no shift
 * definitions yet; give it the default ones (idempotent) so it can be
 * scheduled at all.
 */
async function ensureTemplates(departmentId: string): Promise<void> {
  const count = await db.shiftTemplate.count({ where: { departmentId } });
  if (count > 0) return;
  await db.shiftTemplate.createMany({
    data: TEMPLATE_PRESETS.map((p) => ({ departmentId, ...p })),
    skipDuplicates: true,
  });
}

export async function loadUnitSchedule(
  departmentId: string,
  month: string,
  now = new Date()
): Promise<UnitScheduleView | null> {
  const days = await loadUnitDays(departmentId, monthDayKeys(month), now);
  return days && { ...days, month };
}

export async function loadUnitPeriod(
  departmentId: string,
  periodStart: string,
  now = new Date()
): Promise<UnitPeriodView | null> {
  const dayKeys = periodDayKeys(periodStart);
  const days = await loadUnitDays(departmentId, dayKeys, now);
  if (!days) return null;

  // The 75 h line is per person, not per unit, so a total that left these out would mislead.
  const elsewhere = await db.shift.findMany({
    where: {
      assignedWorkerId: { in: days.members.map((m) => m.userId) },
      departmentId: { not: departmentId },
      status: { in: ["ASSIGNED", "CLOSED"] },
      startsAt: {
        gte: hospitalInstant(dayKeys[0]),
        lt: hospitalInstant(addDaysToKey(dayKeys[dayKeys.length - 1], 1)),
      },
    },
    select: { assignedWorkerId: true, startsAt: true, endsAt: true },
  });
  const hoursElsewhere: Record<string, number> = {};
  for (const s of elsewhere) {
    if (s.assignedWorkerId) hoursElsewhere[s.assignedWorkerId] = (hoursElsewhere[s.assignedWorkerId] ?? 0) + paidHours(s);
  }
  return { ...days, periodStart, hoursElsewhere };
}

/** `dayKeys` are consecutive hospital days, first to last. */
export async function loadUnitDays(
  departmentId: string,
  dayKeys: string[],
  now = new Date()
): Promise<UnitScheduleDays | null> {
  const department = await db.department.findUnique({
    where: { id: departmentId },
    select: {
      id: true,
      name: true,
      code: true,
      iconKey: true,
      unitLabel: true,
      shiftPattern: true,
    },
  });
  if (!department) return null;
  await ensureTemplates(departmentId);

  const from = hospitalInstant(dayKeys[0]);
  const to = hospitalInstant(addDaysToKey(dayKeys[dayKeys.length - 1], 1));

  const [templates, weekly, overrides, memberships, shifts] = await Promise.all([
    db.shiftTemplate.findMany({
      where: { departmentId },
      orderBy: [{ pattern: "asc" }, { sortOrder: "asc" }],
      select: {
        id: true,
        pattern: true,
        code: true,
        label: true,
        startMinute: true,
        endMinute: true,
        sortOrder: true,
      },
    }),
    db.staffingTarget.findMany({
      where: { template: { departmentId } },
      select: { templateId: true, dayOfWeek: true, role: true, count: true },
    }),
    db.staffingTargetOverride.findMany({
      where: {
        template: { departmentId },
        date: { gte: dayKeys[0], lte: dayKeys[dayKeys.length - 1] },
      },
      select: { templateId: true, date: true, role: true, count: true },
    }),
    db.departmentMembership.findMany({
      // A manager or unit clerk is a member for access, not someone to schedule.
      where: { departmentId, user: { role: { in: ROSTER_ROLES } } },
      select: {
        title: true,
        user: {
          select: { id: true, name: true, position: true, isTeamLead: true },
        },
      },
    }),
    db.shift.findMany({
      where: {
        departmentId,
        startsAt: { gte: from, lt: to },
        status: { not: "CANCELLED" },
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
      orderBy: { startsAt: "asc" },
    }),
  ]);

  const members: UnitScheduleMember[] = memberships.map((m) => ({
    userId: m.user.id,
    name: m.user.name,
    position: m.user.position,
    title: m.title,
    isTeamLead: m.user.isTeamLead,
    onRoster: true,
  }));
  const rostered = new Set(members.map((m) => m.userId));
  const floatIds = Array.from(
    new Set(
      shifts.flatMap((s) => (s.assignedWorkerId && !rostered.has(s.assignedWorkerId) ? [s.assignedWorkerId] : []))
    )
  );
  if (floatIds.length > 0) {
    const floats = await db.user.findMany({
      where: { id: { in: floatIds } },
      select: { id: true, name: true, position: true, isTeamLead: true },
    });
    for (const u of floats) {
      members.push({
        userId: u.id,
        name: u.name,
        position: u.position,
        title: "Not on this unit's roster",
        isTeamLead: u.isTeamLead,
        onRoster: false,
      });
    }
  }

  // Overlap, not start date: a window from the evening before still covers the
  // first day, and the last day's night shift runs past the end.
  const availability = await db.availability.findMany({
    where: {
      userId: { in: members.map((m) => m.userId) },
      startsAt: { lt: hospitalInstant(addDaysToKey(dayKeys[dayKeys.length - 1], 2)) },
      endsAt: { gt: from },
    },
    select: { userId: true, startsAt: true, endsAt: true, status: true },
    orderBy: { startsAt: "asc" },
  });

  return {
    department,
    dayKeys,
    today: hospitalDate(now),
    templates,
    weekly,
    overrides,
    members,
    shifts: shifts.map((s) => ({
      ...s,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
    })),
    availability: availability.map((a) => ({
      ...a,
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
    })),
  };
}
