import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const actions = vi.hoisted(() => ({
  placeUnitShift: vi.fn(),
  removeUnitShift: vi.fn(),
  setUnitNeed: vi.fn(),
}));
vi.mock("@/app/actions/unit-schedule", () => actions);

import { UnitScheduleEntry } from "@/features/unit-schedule/unit-schedule-entry";
import type { UnitScheduleView } from "@/lib/unit-schedule/load";
import { hospitalInstant } from "@/lib/timezone";

const iso = (day: string, minute: number) => hospitalInstant(day, minute).toISOString();

function view(): UnitScheduleView {
  return {
    department: { id: "med", name: "Medical/Surgical", code: "MED", iconKey: "cross", unitLabel: "5C", shiftPattern: "EIGHT_HOUR" },
    month: "2030-01",
    dayKeys: ["2030-01-07", "2030-01-08"],
    today: "2030-01-07",
    templates: [
      { id: "d", pattern: "EIGHT_HOUR", code: "D", label: "Day", startMinute: 420, endMinute: 900, sortOrder: 0 },
      { id: "e", pattern: "EIGHT_HOUR", code: "E", label: "Evening", startMinute: 900, endMinute: 1380, sortOrder: 1 },
      { id: "n", pattern: "EIGHT_HOUR", code: "N", label: "Night", startMinute: 1380, endMinute: 420, sortOrder: 2 },
      { id: "d12", pattern: "TWELVE_HOUR", code: "D12", label: "Day", startMinute: 420, endMinute: 1140, sortOrder: 0 },
    ],
    weekly: [
      { templateId: "d", dayOfWeek: "MON", role: "RN", count: 2 },
      { templateId: "d", dayOfWeek: "TUE", role: "RN", count: 2 },
    ],
    overrides: [],
    members: [
      { userId: "ana", name: "Ana Reyes", position: "Registered Nurse", title: "RN", isTeamLead: true, onRoster: true },
      { userId: "ben", name: "Ben Ito", position: "Registered Nurse", title: "RN", isTeamLead: false, onRoster: true },
    ],
    shifts: [
      {
        id: "s1",
        startsAt: iso("2030-01-08", 420),
        endsAt: iso("2030-01-08", 900),
        status: "ASSIGNED",
        roleNeeded: "Registered Nurse",
        assignedWorkerId: "ana",
        version: 3,
      },
    ],
    availability: [],
  };
}

const count = (label: RegExp) => screen.getByRole("button", { name: label }).getAttribute("aria-label");

beforeEach(() => {
  refresh.mockReset();
  Object.values(actions).forEach((a) => a.mockReset());
});

describe("UnitScheduleEntry", () => {
  it("places the selected shift in a tapped cell and moves the running count at once", async () => {
    actions.placeUnitShift.mockResolvedValue({
      ok: true,
      shift: {
        id: "s2",
        startsAt: iso("2030-01-08", 420),
        endsAt: iso("2030-01-08", 900),
        status: "ASSIGNED",
        roleNeeded: "Registered Nurse",
        assignedWorkerId: "ben",
        version: 0,
      },
      message: "Ben Ito: Day on Tue, Jan 8.",
      headsUp: [],
    });
    render(<UnitScheduleEntry view={view()} />);
    expect(count(/^Day RN on Tue, Jan 8:/)).toMatch(/1 scheduled of 2 needed/);

    fireEvent.click(screen.getByRole("button", { name: /^Ben Ito, Tue, Jan 8: nothing scheduled, tap to place D$/ }));

    await waitFor(() => expect(count(/^Day RN on Tue, Jan 8:/)).toMatch(/2 scheduled of 2 needed/));
    expect(actions.placeUnitShift).toHaveBeenCalledWith({
      departmentId: "med",
      userId: "ben",
      date: "2030-01-08",
      templateId: "d",
      reason: null,
    });
    expect(screen.getByRole("button", { name: /^Ben Ito, Tue, Jan 8: D,/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Ben Ito: Day on Tue, Jan 8.");
  });

  it("asks for a reason when the checker needs one, then places with it", async () => {
    actions.placeUnitShift
      .mockResolvedValueOnce({ ok: false, reason: "NEEDS_REASON", message: "Give a reason.", issues: ["Would be 7 days in a row"] })
      .mockResolvedValueOnce({ ok: false, reason: "BLOCKED", message: "Can't put Ben Ito on Day.", issues: [] });
    render(<UnitScheduleEntry view={view()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Evening/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Ben Ito, Mon, Jan 7: nothing scheduled, tap to place E$/ }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Would be 7 days in a row");
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Holiday cover" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule anyway" }));

    await waitFor(() => expect(actions.placeUnitShift).toHaveBeenCalledTimes(2));
    expect(actions.placeUnitShift.mock.calls[1][0]).toMatchObject({ templateId: "e", reason: "Holiday cover" });
    expect(await screen.findByText("Can't put Ben Ito on Day.")).toBeInTheDocument();
  });

  it("removes a shift with the Remove tool, carrying the version it showed", async () => {
    actions.removeUnitShift.mockResolvedValue({ ok: true, message: "Removed Ana Reyes from Tue, Jan 8." });
    render(<UnitScheduleEntry view={view()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Remove/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Ana Reyes, Tue, Jan 8: D, tap to remove$/ }));

    await waitFor(() => expect(count(/^Day RN on Tue, Jan 8:/)).toMatch(/0 scheduled of 2 needed/));
    expect(actions.removeUnitShift).toHaveBeenCalledWith({ departmentId: "med", shiftId: "s1", version: 3 });
  });

  it("changes one day's needed number from its count", async () => {
    actions.setUnitNeed.mockResolvedValue({ ok: true, message: "Day RN on Mon, Jan 7 set to 3." });
    render(<UnitScheduleEntry view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Day RN on Mon, Jan 7: 0 scheduled of 2 needed/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Increase Day RN needed" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(count(/^Day RN on Mon, Jan 7:/)).toMatch(/0 scheduled of 3 needed, changed from the usual 2/));
    expect(actions.setUnitNeed).toHaveBeenCalledWith({
      templateId: "d",
      date: "2030-01-07",
      role: "RN",
      count: 3,
      reason: null,
      expected: null,
    });
  });

  it("shows declared availability per shift, and flags a shift outside it", () => {
    const v = view();
    v.availability = [
      { userId: "ben", startsAt: iso("2030-01-08", 420), endsAt: iso("2030-01-08", 900), status: "AVAILABLE" },
      { userId: "ana", startsAt: iso("2030-01-08", 0), endsAt: iso("2030-01-08", 1440), status: "UNAVAILABLE" },
    ];
    render(<UnitScheduleEntry view={v} />);
    const ben = screen.getByRole("button", {
      name: "Ben Ito, Tue, Jan 8: nothing scheduled, available 07:00-15:00, tap to place D",
    });
    const marks = Array.from(ben.querySelectorAll("[data-availability]")).map((m) => m.getAttribute("data-availability"));
    expect(marks).toEqual(["AVAILABLE", "NONE", "NONE"]);
    expect(
      screen.getByRole("button", {
        name: "Ana Reyes, Tue, Jan 8: D, not available all day, marked not available during this shift, tap to place D",
      })
    ).toBeInTheDocument();
  });

  it("always counts RN, RPN and aides, even where the unit has no target for one", () => {
    render(<UnitScheduleEntry view={view()} />);
    expect(count(/^Day RPN on Tue, Jan 8:/)).toMatch(/0 scheduled of 0 needed/);
    expect(count(/^Day HCA on Tue, Jan 8:/)).toMatch(/0 scheduled of 0 needed/);
  });

  it("keeps past days read-only", () => {
    const v = view();
    v.today = "2030-01-08";
    render(<UnitScheduleEntry view={v} />);
    expect(screen.getByRole("button", { name: /^Ben Ito, Mon, Jan 7: nothing scheduled, past day$/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Day RN on Mon, Jan 7:/ })).toBeNull();
  });
});
