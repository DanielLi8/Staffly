import { describe, expect, it } from "vitest";
import { describeAudit } from "@/lib/daily-log/audit";
import { buildDailyLog, contactedBySteps, daySummary, type RawEntry } from "@/lib/daily-log/entries";
import { dailyLogHref, parseDailyLogFilters } from "@/lib/daily-log/filters";

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 0, 5, 12, minute, second));

function entry(id: string, minute: number, over: Partial<RawEntry> = {}): RawEntry {
  return {
    id,
    at: at(minute),
    kind: "shift",
    title: id,
    details: null,
    actorName: "Sarah",
    shift: null,
    contacted: [],
    steps: [],
    bulk: null,
    ...over,
  };
}

const placed = (id: string, minute: number, key = "PLACED:sarah") =>
  entry(id, minute, { details: `Scheduled ${id}.`, bulk: { key, title: (n) => `${n} shifts scheduled` } });

describe("buildDailyLog", () => {
  it("puts the day in the order it happened", () => {
    expect(buildDailyLog([entry("b", 20), entry("a", 5), entry("c", 40)]).map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("folds a run of the same bulk job into one line that keeps every step", () => {
    const log = buildDailyLog([placed("a", 1), placed("b", 2), placed("c", 3), placed("d", 4), entry("call", 5)]);
    expect(log.map((e) => e.title)).toEqual(["4 shifts scheduled", "call"]);
    expect(log[0].steps.map((s) => s.text)).toEqual(["Scheduled a.", "Scheduled b.", "Scheduled c.", "Scheduled d."]);
  });

  it("leaves short runs, other people's work and interrupted runs alone", () => {
    expect(buildDailyLog([placed("a", 1), placed("b", 2), placed("c", 3)])).toHaveLength(3);
    expect(
      buildDailyLog([placed("a", 1), placed("b", 2), placed("c", 3, "PLACED:james"), placed("d", 4, "PLACED:james")])
    ).toHaveLength(4);
    expect(
      buildDailyLog([placed("a", 1), placed("b", 2), entry("call", 3), placed("c", 4), placed("d", 5)])
    ).toHaveLength(5);
  });
});

describe("contactedBySteps", () => {
  const steps = [
    { id: "t1", shiftId: "s1", action: "CALLOUT_TIER1_SENT", at: at(0) },
    { id: "t2", shiftId: "s1", action: "CALLOUT_ESCALATED", at: at(30) },
    { id: "other", shiftId: "s2", action: "CALLOUT_TIER1_SENT", at: at(1) },
  ];

  it("names each person once, under the step that messaged them", () => {
    const result = contactedBySteps(steps, [
      { shiftId: "s1", tier: 1, name: "Maria", at: at(0, 1) },
      { shiftId: "s1", tier: 1, name: "Maria", at: at(0, 2) },
      { shiftId: "s1", tier: 2, name: "David", at: at(30, 1) },
      { shiftId: "s2", tier: 1, name: "Aisha", at: at(1, 1) },
    ]);
    expect(Object.fromEntries(result)).toEqual({ t1: ["Maria"], t2: ["David"], other: ["Aisha"] });
  });

  it("leaves out people picked by hand, whose own line already names them", () => {
    expect(contactedBySteps(steps, [{ shiftId: "s1", tier: 0, name: "Tom", at: at(5) }]).size).toBe(0);
  });
});

describe("daily log filters", () => {
  const today = "2026-01-05";

  it("falls back to today for junk, impossible and future days", () => {
    for (const day of ["", "junk", "2025-02-31", "2026-01-06"]) {
      expect(parseDailyLogFilters({ day }, today).day).toBe(today);
    }
    expect(parseDailyLogFilters({ day: "2025-12-31" }, today).day).toBe("2025-12-31");
  });

  it("round-trips through the URL", () => {
    const filters = { day: "2026-01-04", personId: "p1", departmentId: "d1" };
    const params = Object.fromEntries(new URL(dailyLogHref(filters), "http://x").searchParams);
    expect(parseDailyLogFilters(params, today)).toEqual(filters);
  });
});

describe("wording", () => {
  it("sums up the day, or says nothing", () => {
    expect(daySummary({ calls: 1, messaged: 12, posted: 0, assigned: 2 })).toBe(
      "1 phone call, 12 people messaged, 2 shifts awarded"
    );
    expect(daySummary({ calls: 0, messaged: 0, posted: 0, assigned: 0 })).toBeNull();
  });

  it("says who an account change was about, and why", () => {
    expect(
      describeAudit({ action: "STAFF_DEACTIVATED", metadata: { reason: "Left" } }, { target: "Maria", department: null })
    ).toEqual({ kind: "staff", title: "Account deactivated", details: "Maria, reason: Left" });
  });
});
