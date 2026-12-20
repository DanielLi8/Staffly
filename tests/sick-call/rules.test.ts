import { describe, it, expect } from "vitest";
import { SICK_CALL_MESSAGES, coverShiftWindow, sickCallBlockReason } from "@/lib/sick-call/rules";

const now = new Date("2026-12-20T14:07:00.000Z");
const HOUR = 60 * 60 * 1000;
const at = (offsetHours: number) => new Date(now.getTime() + offsetHours * HOUR);

describe("sickCallBlockReason", () => {
  const assigned = { status: "ASSIGNED" as const, assignedWorkerId: "w1", startsAt: at(2), endsAt: at(14) };

  it("allows an assigned shift that has not ended", () => {
    expect(sickCallBlockReason(assigned, now)).toBeNull();
    expect(sickCallBlockReason({ ...assigned, startsAt: at(-3) }, now)).toBeNull();
  });

  it("refuses a shift nobody is assigned to", () => {
    expect(sickCallBlockReason({ ...assigned, status: "OPEN", assignedWorkerId: null }, now)).toBe(
      SICK_CALL_MESSAGES.notAssigned
    );
    expect(sickCallBlockReason({ ...assigned, assignedWorkerId: null }, now)).toBe(SICK_CALL_MESSAGES.notAssigned);
  });

  it("refuses a shift that is already a sick call, cancelled or closed", () => {
    for (const status of ["SICK_CALL", "CANCELLED", "CLOSED"] as const) {
      expect(sickCallBlockReason({ ...assigned, status }, now)).toBe(SICK_CALL_MESSAGES.notAssigned);
    }
  });

  it("refuses a shift that has ended, including one ending right now", () => {
    expect(sickCallBlockReason({ ...assigned, startsAt: at(-12), endsAt: at(-1) }, now)).toBe(SICK_CALL_MESSAGES.ended);
    expect(sickCallBlockReason({ ...assigned, startsAt: at(-12), endsAt: now }, now)).toBe(SICK_CALL_MESSAGES.ended);
  });
});

describe("coverShiftWindow", () => {
  it("covers the whole shift when it has not started", () => {
    expect(coverShiftWindow({ startsAt: at(2), endsAt: at(14) }, now)).toEqual({ startsAt: at(2), endsAt: at(14) });
  });

  it("starts a cover for a shift under way at the next quarter hour", () => {
    // now is 14:07 UTC -> 14:15
    expect(coverShiftWindow({ startsAt: at(-3), endsAt: at(5) }, now)).toEqual({
      startsAt: new Date("2026-12-20T14:15:00.000Z"),
      endsAt: at(5),
    });
  });

  it("moves to the following quarter when now is exactly on one, so the start stays in the future", () => {
    const onQuarter = new Date("2026-12-20T14:15:00.000Z");
    expect(coverShiftWindow({ startsAt: at(-3), endsAt: at(5) }, onQuarter)?.startsAt).toEqual(
      new Date("2026-12-20T14:30:00.000Z")
    );
  });

  it("treats a shift starting this very moment as under way", () => {
    expect(coverShiftWindow({ startsAt: now, endsAt: at(8) }, now)?.startsAt).toEqual(
      new Date("2026-12-20T14:15:00.000Z")
    );
  });

  it("returns null when the shift ends before the next quarter hour", () => {
    expect(coverShiftWindow({ startsAt: at(-8), endsAt: new Date("2026-12-20T14:15:00.000Z") }, now)).toBeNull();
    expect(coverShiftWindow({ startsAt: at(-8), endsAt: new Date("2026-12-20T14:10:00.000Z") }, now)).toBeNull();
  });
});
