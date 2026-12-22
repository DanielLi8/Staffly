import { describe, expect, it } from "vitest";
import {
  rotationDayIndex,
  rotationShifts,
  rotationWeekOn,
  startsOnForWeek,
  sundayOf,
  validateRotation,
} from "@/lib/schedule-planner/rotation";
import { planDayKeys, planPeriod, planPeriodLabel, suggestedFirstMonth, validatePlanPeriod } from "@/lib/schedule-planner/period";
import { dayKeysBetween } from "@/lib/timezone";

const rotation = { weeks: 6, startsOn: "2027-01-03", days: [{ dayIndex: 1, templateId: "d" }, { dayIndex: 41, templateId: "n" }] };

describe("rotation", () => {
  it("repeats every six weeks, before and after its first day, across the DST change", () => {
    expect(rotationDayIndex(rotation, "2027-01-03")).toBe(0);
    expect(rotationDayIndex(rotation, "2027-01-02")).toBe(41);
    expect(rotationDayIndex(rotation, "2027-03-28")).toBe(0);
    expect(Array.from(rotationShifts(rotation, dayKeysBetween("2027-01-01", "2027-02-28")))).toEqual([
      ["2027-01-02", "n"],
      ["2027-01-04", "d"],
      ["2027-02-13", "n"],
      ["2027-02-15", "d"],
    ]);
  });

  it("says which week a date is in, and can be set from that week", () => {
    expect(sundayOf("2027-01-01")).toBe("2026-12-27");
    for (const week of [1, 4, 6]) {
      const startsOn = startsOnForWeek("2026-12-27", week);
      expect(rotationWeekOn({ weeks: 6, startsOn }, "2026-12-27")).toBe(week);
    }
  });

  it("refuses patterns that can't repeat cleanly", () => {
    expect(validateRotation(rotation)).toBeNull();
    expect(validateRotation({ ...rotation, weeks: 0 })).toMatch(/1 to 12 weeks/);
    expect(validateRotation({ ...rotation, startsOn: "2027-01-04" })).toMatch(/Sunday/);
    expect(validateRotation({ ...rotation, weeks: 2 })).toMatch(/outside its weeks/);
    expect(validateRotation({ ...rotation, days: [rotation.days[0], rotation.days[0]] })).not.toBeNull();
  });
});

describe("plan period", () => {
  it("covers whole months, across a year end", () => {
    const period = planPeriod("2026-12", 2);
    expect(period).toEqual({ firstMonth: "2026-12", lastMonth: "2027-01" });
    expect(planPeriodLabel(period)).toBe("December 2026 to January 2027");
    expect(planPeriodLabel(planPeriod("2027-01", 2))).toBe("January to February 2027");
    const days = planDayKeys(planPeriod("2027-01", 2));
    expect([days.length, days[0], days[58]]).toEqual([59, "2027-01-01", "2027-02-28"]);
  });

  it("suggests the month after the last published schedule, never before next month", () => {
    expect(suggestedFirstMonth("2026-12-22", null)).toBe("2027-01");
    expect(suggestedFirstMonth("2026-12-22", "2027-02")).toBe("2027-03");
    expect(suggestedFirstMonth("2026-12-22", "2026-10")).toBe("2027-01");
  });

  it("refuses past months and odd lengths", () => {
    expect(validatePlanPeriod("2027-01", 2, "2026-12-22")).toBeNull();
    expect(validatePlanPeriod("2026-11", 2, "2026-12-22")).not.toBeNull();
    expect(validatePlanPeriod("2028-01", 2, "2026-12-22")).not.toBeNull();
    expect(validatePlanPeriod("2027-01", 4, "2026-12-22")).not.toBeNull();
  });
});
