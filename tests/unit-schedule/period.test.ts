import { describe, it, expect } from "vitest";
import {
  addPeriods,
  parsePeriodStart,
  periodDayKeys,
  periodLabel,
  periodStartFor,
  startsNewWeek,
} from "@/lib/unit-schedule/period";

describe("unit schedule pay periods", () => {
  it("finds the period a day is in, on both edges", () => {
    expect(periodStartFor("2026-08-23")).toBe("2026-08-23");
    expect(periodStartFor("2026-09-05")).toBe("2026-08-23");
    expect(periodStartFor("2026-09-06")).toBe("2026-09-06");
    expect(periodStartFor("2026-08-22")).toBe("2026-08-09");
  });

  it("lists 14 days across a year boundary, starting on a Sunday", () => {
    const days = periodDayKeys("2026-12-27");
    expect(days).toHaveLength(14);
    expect([days[0], days[13]]).toEqual(["2026-12-27", "2027-01-09"]);
    expect(days.filter((d) => startsNewWeek(days, d))).toEqual(["2027-01-03"]);
  });

  it("keeps 14-day steps across a clock change", () => {
    const start = periodStartFor("2026-11-01");
    expect(addPeriods(addPeriods(start, 1), -1)).toBe(start);
    expect(periodStartFor(addPeriods(start, 1))).toBe(addPeriods(start, 1));
  });

  it("names the period with the year it ends in", () => {
    expect(periodLabel("2026-12-27")).toBe("Dec 27 - Jan 9, 2027");
    expect(periodLabel("2027-01-10")).toBe("Jan 10-23, 2027");
  });

  it("reads ?period=, then ?month=, then today", () => {
    const today = "2026-12-22";
    expect(parsePeriodStart({ period: "2027-01-05" }, today)).toBe("2026-12-27");
    expect(parsePeriodStart({ period: "nonsense" }, today)).toBe("2026-12-13");
    expect(parsePeriodStart({ month: "2027-01" }, today)).toBe("2026-12-27");
    expect(parsePeriodStart({ month: "2026-12" }, today)).toBe("2026-12-13");
    expect(parsePeriodStart({}, today)).toBe("2026-12-13");
  });
});
