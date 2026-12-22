import { describe, expect, it } from "vitest";
import { calloutOutcome, sickCallOutcome, type CalloutShiftState } from "@/lib/call-history/outcome";

const now = new Date("2030-01-10T12:00:00Z");
const later = new Date("2030-01-10T20:00:00Z");
const earlier = new Date("2030-01-10T08:00:00Z");

const shift = (over: Partial<CalloutShiftState>): CalloutShiftState => ({
  status: "OPEN",
  endsAt: later,
  assignedName: null,
  sickName: null,
  ...over,
});

describe("calloutOutcome", () => {
  it.each([
    [shift({ status: "ASSIGNED", assignedName: "Ana Ruiz" }), "Covered by Ana Ruiz", "covered"],
    [shift({}), "Still looking for cover", "active"],
    [shift({ endsAt: earlier }), "Not filled", "unfilled"],
    [shift({ status: "CANCELLED" }), "Cancelled", "neutral"],
    [shift({ status: "CLOSED" }), "Closed", "neutral"],
    [shift({ status: "SICK_CALL", sickName: "Ana Ruiz" }), "Ana Ruiz took it, then called in sick", "attention"],
  ])("%o reads %s", (state, label, tone) => {
    expect(calloutOutcome(state, now)).toEqual({ label, tone });
  });
});

describe("sickCallOutcome", () => {
  it("separates a decision still open from one that was never made", () => {
    expect(sickCallOutcome({ status: "PENDING", shiftEndsAt: later, cover: null }, now).label).toBe("Cover not decided yet");
    expect(sickCallOutcome({ status: "PENDING", shiftEndsAt: earlier, cover: null }, now).label).toBe(
      "Shift ended with no cover decision"
    );
  });

  it("takes the cover shift's outcome once cover was posted", () => {
    const cover = shift({ status: "ASSIGNED", assignedName: "Ana Ruiz" });
    expect(sickCallOutcome({ status: "COVER_POSTED", shiftEndsAt: later, cover }, now).label).toBe("Covered by Ana Ruiz");
    expect(sickCallOutcome({ status: "LEFT_UNCOVERED", shiftEndsAt: later, cover: null }, now).label).toBe("Left uncovered");
  });
});
