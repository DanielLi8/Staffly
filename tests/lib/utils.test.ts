import { describe, it, expect } from "vitest";
import { getInitials, formatDateTime, formatShiftRange } from "@/lib/utils";

describe("getInitials", () => {
  it("returns two uppercase letters from a full name", () => {
    expect(getInitials("Maria Santos")).toBe("MS");
  });

  it("returns one letter for a single-word name", () => {
    expect(getInitials("Admin")).toBe("A");
  });

  it("caps at 2 characters", () => {
    expect(getInitials("John Michael Smith")).toBe("JM");
  });
});

describe("formatShiftRange", () => {
  it("formats start and end times correctly", () => {
    const start = new Date("2026-04-10T07:00:00");
    const end = new Date("2026-04-10T15:00:00");
    const result = formatShiftRange(start, end);
    expect(result).toContain("–");
    expect(result).toContain("7:00 AM");
    expect(result).toContain("3:00 PM");
  });
});

describe("formatDateTime", () => {
  it("carries the hospital-time clock, not just the date (activity log)", () => {
    // 23:01:12Z = 6:01 PM in the hospital zone (America/New_York, EST).
    expect(formatDateTime(new Date("2026-12-20T23:01:12Z"))).toBe("Dec 20, 2026 · 6:01 PM");
  });

  it("dates an event by the hospital calendar day, whatever the server zone", () => {
    // 03:30Z on Dec 21 is still Dec 20 at the hospital.
    expect(formatDateTime(new Date("2026-12-21T03:30:00Z"))).toBe("Dec 20, 2026 · 10:30 PM");
  });
});
