/**
 * Checks for draft shifts, and filling a person's draft from their rotation.
 * PURE: no DB, no clock.
 *
 * Every draft shift goes through the shared rule checker in the `PLANNING`
 * context against the shifts the person really has plus the rest of their
 * draft, so a schedule can't be drafted that the checker would refuse.
 */
import {
  evaluateAssignment,
  type AssignmentEvaluation,
  type SchedulePolicy,
  type ScheduleShift,
} from "@/lib/schedule-rules";
import type { AvailabilityRowLike } from "@/lib/availability/blocks";
import { hospitalInstant } from "@/lib/timezone";
import { endsNextDay, MINUTES_PER_DAY } from "@/lib/staffing/templates";
import { rotationShifts, type RotationPattern } from "./rotation";

/** Days either side of a shift that can matter to it: its pay period plus a 7-day streak. */
export const CONTEXT_DAYS = 21;
const CONTEXT_MS = CONTEXT_DAYS * 86_400_000;

export interface PlanTemplate {
  id: string;
  code: string;
  startMinute: number;
  endMinute: number;
}

export interface PlanPerson {
  position: string | null;
  departmentIds: string[];
  /** Shifts they hold outside this draft, in every unit. */
  shifts: ScheduleShift[];
  availability: AvailabilityRowLike[];
}

export interface PlanUnit {
  id: string;
  name: string;
}

/** When a template starts and ends on a day. */
export function templateWindow(
  date: string,
  t: Pick<PlanTemplate, "startMinute" | "endMinute">
): { startsAt: Date; endsAt: Date } {
  return {
    startsAt: hospitalInstant(date, t.startMinute),
    endsAt: hospitalInstant(date, t.endMinute + (endsNextDay(t.startMinute, t.endMinute) ? MINUTES_PER_DAY : 0)),
  };
}

export function draftScheduleShift(id: string, date: string, t: PlanTemplate, unit: PlanUnit): ScheduleShift {
  return { id, ...templateWindow(date, t), status: "ASSIGNED", departmentId: unit.id, departmentName: null };
}

/** May this person work `template` on `date`, given their other shifts and the rest of the draft? */
export function evaluateDraftShift(input: {
  id?: string;
  date: string;
  template: PlanTemplate;
  person: PlanPerson;
  draft: readonly ScheduleShift[];
  unit: PlanUnit;
  now: Date;
  policy: SchedulePolicy;
}): AssignmentEvaluation {
  const { person, unit } = input;
  const window = templateWindow(input.date, input.template);
  const near = (s: ScheduleShift) => Math.abs(s.startsAt.getTime() - window.startsAt.getTime()) <= CONTEXT_MS;
  return evaluateAssignment({
    shift: {
      id: input.id,
      ...window,
      roleNeeded: person.position?.trim() || "an unrecorded position",
      status: "OPEN",
      departmentId: unit.id,
      departmentName: unit.name,
    },
    person: {
      position: person.position,
      departmentIds: person.departmentIds,
      shifts: [...person.shifts, ...input.draft].filter(near),
      availability: person.availability,
      timeOff: [],
    },
    now: input.now,
    context: "PLANNING",
    policy: input.policy,
  });
}

export function blockMessages(evaluation: AssignmentEvaluation): string[] {
  return evaluation.issues.filter((i) => i.severity === "BLOCK").map((i) => i.message);
}

export interface SkippedDay {
  date: string;
  code: string;
  message: string;
}

/**
 * The person's rotation as draft shifts. Days that have already begun, days
 * with a hand-placed draft shift, and days they already work on this unit are
 * left alone; a day the rules block is skipped and reported. A long run of
 * days is what the rotation is, so it doesn't ask for a reason.
 */
export function fillFromRotation(input: {
  rotation: RotationPattern;
  dayKeys: readonly string[];
  templates: ReadonlyMap<string, PlanTemplate>;
  person: PlanPerson;
  /** Hand-placed draft shifts that stay. */
  kept: readonly { id: string; date: string; templateId: string }[];
  unit: PlanUnit;
  now: Date;
  policy: SchedulePolicy;
}): { placed: { date: string; templateId: string }[]; skipped: SkippedDay[] } {
  const { person, templates, unit, now, policy } = input;
  const keptDates = new Set(input.kept.map((k) => k.date));
  const draft = input.kept.flatMap((k) => {
    const t = templates.get(k.templateId);
    return t ? [draftScheduleShift(k.id, k.date, t, unit)] : [];
  });
  const heldHere = new Set(person.shifts.filter((s) => s.departmentId === unit.id).map((s) => s.startsAt.getTime()));

  const placed: { date: string; templateId: string }[] = [];
  const skipped: SkippedDay[] = [];
  for (const [date, templateId] of Array.from(rotationShifts(input.rotation, input.dayKeys))) {
    const template = templates.get(templateId);
    if (!template || keptDates.has(date)) continue;
    const { startsAt } = templateWindow(date, template);
    if (startsAt <= now || heldHere.has(startsAt.getTime())) continue;
    const evaluation = evaluateDraftShift({ date, template, person, draft, unit, now, policy });
    if (evaluation.blocked) {
      skipped.push({ date, code: template.code, message: blockMessages(evaluation)[0] });
      continue;
    }
    placed.push({ date, templateId });
    draft.push(draftScheduleShift(`rotation-${date}`, date, template, unit));
  }
  return { placed, skipped };
}
