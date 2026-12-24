import { describe, expect, it } from "vitest";
import { addsHours, timeEditDetails, uncoveredHours } from "@/lib/shifts/time-edit";

const at = (hour: number, minute = 0) => new Date(2026, 0, 5, hour, minute);
const hours = (from: Date, to: Date) => ({ startsAt: from, endsAt: to });
const day = hours(at(7), at(19));

describe("uncoveredHours", () => {
  it("is what's left after someone leaves early, from the next quarter hour", () => {
    expect(uncoveredHours(day, hours(at(7), at(15)), at(9))).toEqual([hours(at(15), at(19))]);
    expect(uncoveredHours(day, hours(at(7), at(15)), at(15, 20))).toEqual([hours(at(15, 30), at(19))]);
  });

  it("covers a late start and both ends at once", () => {
    expect(uncoveredHours(day, hours(at(9), at(17)), at(5))).toEqual([hours(at(7), at(9)), hours(at(17), at(19))]);
  });

  it("is the whole old shift when it moved elsewhere in the day", () => {
    expect(uncoveredHours(hours(at(7), at(11)), hours(at(12), at(16)), at(5))).toEqual([hours(at(7), at(11))]);
  });

  it("is nothing for longer hours, hours already over, or a few minutes", () => {
    expect(uncoveredHours(day, hours(at(6), at(20)), at(5))).toEqual([]);
    expect(uncoveredHours(day, hours(at(7), at(15)), at(19, 30))).toEqual([]);
    expect(uncoveredHours(day, hours(at(7), at(18, 45)), at(9))).toEqual([]);
  });
});

it("only checks edits that reach outside the old hours", () => {
  expect(addsHours(day, hours(at(8), at(18)))).toBe(false);
  expect(addsHours(day, hours(at(7), at(20)))).toBe(true);
  expect(addsHours(day, hours(at(6), at(15)))).toBe(true);
});

it("logs the reason and note", () => {
  const after = hours(at(7), at(15));
  expect(timeEditDetails(day, after, "LEFT_EARLY", "")).toMatch(/^Time changed from .* to .*\. Reason: Left early$/);
  expect(timeEditDetails(day, after, "EMERGENCY", "Child ill")).toContain("Reason: Left for an emergency: Child ill");
  expect(timeEditDetails(day, after, "OTHER", "Unit closed")).toContain("Reason: Unit closed");
  expect(timeEditDetails(day, after, null, "")).not.toContain("Reason");
});
