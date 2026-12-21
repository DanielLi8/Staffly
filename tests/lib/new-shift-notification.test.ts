import { describe, it, expect } from "vitest";
import { newShiftNotificationView } from "@/lib/new-shift-notification";

const now = new Date("2026-12-20T12:00:00Z");
const later = new Date("2026-12-21T12:00:00Z");
const earlier = new Date("2026-12-19T12:00:00Z");

describe("a New Shift Available notification follows the shift (QA)", () => {
  it("still offers an open shift", () => {
    expect(newShiftNotificationView({ status: "OPEN", endsAt: later, assignedToViewer: false }, now)).toEqual({
      open: true,
    });
  });

  it("says filled once someone else got it", () => {
    expect(newShiftNotificationView({ status: "ASSIGNED", endsAt: later, assignedToViewer: false }, now)).toEqual({
      open: false,
      title: "Shift Filled",
      note: "This shift has been filled.",
    });
  });

  it("tells the winner it is theirs", () => {
    const view = newShiftNotificationView({ status: "ASSIGNED", endsAt: later, assignedToViewer: true }, now);
    expect(view).toMatchObject({ open: false, note: "You were assigned this shift." });
  });

  it("says cancelled for a pulled shift", () => {
    const view = newShiftNotificationView({ status: "CANCELLED", endsAt: later, assignedToViewer: false }, now);
    expect(view).toMatchObject({ open: false, title: "Shift Cancelled" });
  });

  it("stops offering an open shift that has already ended, like the bid form", () => {
    const view = newShiftNotificationView({ status: "OPEN", endsAt: earlier.toISOString(), assignedToViewer: false }, now);
    expect(view).toMatchObject({ open: false, title: "Shift Closed" });
  });
});
