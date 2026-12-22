import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { DayOfWeek } from "@prisma/client";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const actions = vi.hoisted(() => ({
  saveWeeklyTargets: vi.fn(),
  setDateTargets: vi.fn(),
  resetDateTargets: vi.fn(),
  updateShiftTemplate: vi.fn(),
  setShiftPattern: vi.fn(),
}));
vi.mock("@/app/actions/staffing-targets", () => actions);

import { StaffingTargetsEditor } from "@/features/staffing-targets/staffing-targets-editor";
import type { StaffingTargetsView } from "@/lib/staffing/store";

const WEEKDAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI"];
const ALL: DayOfWeek[] = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

function view(overrides: Partial<StaffingTargetsView> = {}): StaffingTargetsView {
  return {
    department: {
      id: "dept-med",
      name: "Medical/Surgical",
      code: "MED",
      iconKey: "cross",
      unitLabel: "5C",
      location: null,
      shiftPattern: "EIGHT_HOUR",
    },
    templates: [
      { id: "d", pattern: "EIGHT_HOUR", code: "D", label: "Day", startMinute: 420, endMinute: 900, leadRequired: true, sortOrder: 0 },
      { id: "e", pattern: "EIGHT_HOUR", code: "E", label: "Evening", startMinute: 900, endMinute: 1380, leadRequired: true, sortOrder: 1 },
      { id: "n", pattern: "EIGHT_HOUR", code: "N", label: "Night", startMinute: 1380, endMinute: 420, leadRequired: true, sortOrder: 2 },
      { id: "d12", pattern: "TWELVE_HOUR", code: "D12", label: "Day", startMinute: 420, endMinute: 1140, leadRequired: true, sortOrder: 0 },
      { id: "n12", pattern: "TWELVE_HOUR", code: "N12", label: "Night", startMinute: 1140, endMinute: 420, leadRequired: true, sortOrder: 1 },
    ],
    weekly: [
      // Day RN: 5 weekdays, 4 weekends.
      ...ALL.map((dayOfWeek) => ({ templateId: "d", dayOfWeek, role: "RN" as const, count: WEEKDAYS.includes(dayOfWeek) ? 5 : 4 })),
      // Day PSW differs across the weekdays (Mon 3, the rest 2).
      ...WEEKDAYS.map((dayOfWeek) => ({ templateId: "d", dayOfWeek, role: "PSW" as const, count: dayOfWeek === "MON" ? 3 : 2 })),
    ],
    overrides: [
      {
        id: "o1",
        templateId: "d",
        date: "2030-01-05",
        role: "RN",
        count: 6,
        reason: "Census 31 of 30",
        setByName: "Sarah Chen",
        updatedAt: "2030-01-01T12:00:00.000Z",
      },
    ],
    history: [{ id: "h1", at: "2030-01-01T12:00:00.000Z", actorName: "Sarah Chen", line: "Day RN, Weekdays: 4 → 5" }],
    today: "2030-01-01",
    ...overrides,
  };
}

const weeklyCard = () => screen.getByRole("region", { name: "Usual week" });

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(actions)) fn.mockResolvedValue({ ok: true, message: "Saved 1 change." });
});

describe("StaffingTargetsEditor - weekly numbers", () => {
  it("shows weekday and weekend numbers per shift and role, and the range where the days differ", () => {
    render(<StaffingTargetsEditor view={view()} />);
    expect(screen.getByRole("textbox", { name: "Day RN, weekdays" })).toHaveValue("5");
    expect(screen.getByRole("textbox", { name: "Day RN, weekends" })).toHaveValue("4");
    const varies = screen.getByRole("textbox", { name: /^Day PSW, weekdays \(varies: Mon 3, Tue 2/ });
    expect(varies).toHaveValue("");
    expect(varies).toHaveAttribute("placeholder", "2–3");
    // Only the department's 8-hour shifts carry targets.
    expect(within(weeklyCard()).getAllByText("Evening")).toHaveLength(2);
    expect(within(weeklyCard()).queryByText(/07:00-19:00/)).not.toBeInTheDocument();
  });

  it("saves a weekday edit as one change covering Mon-Fri, with the numbers the admin saw", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase Day RN, weekdays" }));
    expect(screen.getByRole("textbox", { name: "Day RN, weekdays" })).toHaveValue("6");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.saveWeeklyTargets).toHaveBeenCalledTimes(1));
    expect(actions.saveWeeklyTargets).toHaveBeenCalledWith({
      departmentId: "dept-med",
      changes: [{ templateId: "d", role: "RN", count: 6, days: WEEKDAYS, before: [5, 5, 5, 5, 5] }],
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved 1 change.");
    expect(refresh).toHaveBeenCalled();
  });

  it("sets every day of a varying group when the admin types a number", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.change(screen.getByRole("textbox", { name: /^Day PSW, weekdays/ }), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.saveWeeklyTargets).toHaveBeenCalled());
    // Monday was already 3, so only Tue-Fri change.
    expect(actions.saveWeeklyTargets.mock.calls[0][0].changes).toEqual([
      { templateId: "d", role: "PSW", count: 3, days: ["TUE", "WED", "THU", "FRI"], before: [2, 2, 2, 2] },
    ]);
  });

  it("edits a single day in the Each day layout, with arrow keys", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Each day" }));
    expect(screen.queryByRole("button", { name: /Increase Day RN, Sat/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Day RN, Sat" }), { key: "ArrowUp" });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.saveWeeklyTargets).toHaveBeenCalled());
    expect(actions.saveWeeklyTargets.mock.calls[0][0].changes).toEqual([
      { templateId: "d", role: "RN", count: 5, days: ["SAT"], before: [4] },
    ]);
  });

  it("discards unsaved edits", () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Decrease Day RN, weekends" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("textbox", { name: "Day RN, weekends" })).toHaveValue("4");
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("shows a stale save's message and reloads the latest numbers", async () => {
    actions.saveWeeklyTargets.mockResolvedValue({
      ok: false,
      reason: "STALE",
      message: "Someone else changed these numbers while you were editing.",
    });
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase Day RN, weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Someone else changed these numbers");
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Day RN, weekdays" })).toHaveValue("5");
  });
});

describe("StaffingTargetsEditor - specific dates", () => {
  const datesCard = () => within(screen.getByRole("region", { name: "Specific dates" }));
  const date = (name: RegExp) => datesCard().getByRole("button", { name });
  const dayRn = () => screen.getByRole("textbox", { name: /^Day RN, picked dates/ });
  const seenSat = { templateId: "d", date: "2030-01-05", role: "RN", count: 6 };

  it("shows how many people each date needs, and which dates differ from usual", () => {
    render(<StaffingTargetsEditor view={view()} />);
    expect(date(/^Monday, January 7, 8 needed$/)).toBeInTheDocument();
    expect(date(/^Saturday, January 5, 6 needed, usually 4$/)).toHaveTextContent("+2");
    expect(datesCard().getByText("No dates picked")).toBeInTheDocument();
  });

  it("sets one number on several tapped dates, sending the exceptions the admin saw", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(date(/January 5,/));
    fireEvent.click(date(/January 7,/));
    expect(datesCard().getByText("2 dates picked")).toBeInTheDocument();
    // Sat Jan 5 has 6, Mon Jan 7 the usual 5: the first step up levels them.
    expect(dayRn()).toHaveAttribute("placeholder", "5–6");
    fireEvent.click(screen.getByRole("button", { name: "Increase Day RN, picked dates" }));
    fireEvent.click(screen.getByRole("button", { name: "Increase Day RN, picked dates" }));
    expect(dayRn()).toHaveValue("7");
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Flu surge" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 2 dates" }));
    await waitFor(() =>
      expect(actions.setDateTargets).toHaveBeenCalledWith({
        departmentId: "dept-med",
        dates: ["2030-01-05", "2030-01-07"],
        cells: [{ templateId: "d", role: "RN", count: 7 }],
        reason: "Flu surge",
        expected: [seenSat],
      })
    );
    expect(await datesCard().findByText("No dates picked")).toBeInTheDocument();
  });

  it("keeps the numbers typed when another date is added before saving", () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(date(/January 7,/));
    fireEvent.change(dayRn(), { target: { value: "8" } });
    fireEvent.click(date(/January 8,/));
    expect(dayRn()).toHaveValue("8");
    expect(date(/January 8, 10 needed, usually 7/)).toHaveAttribute("aria-pressed", "true");
  });

  it("picks all weekends of a month, one weekday, and across months", () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(datesCard().getByRole("button", { name: "Weekends" }));
    expect(datesCard().getByText("Jan 5-6, Jan 12-13, Jan 19-20, Jan 26-27")).toBeInTheDocument();
    fireEvent.click(datesCard().getByRole("button", { name: "All Sundays in January 2030" }));
    expect(datesCard().getByText("Jan 5, Jan 12, Jan 19, Jan 26")).toBeInTheDocument();
    fireEvent.click(datesCard().getByRole("button", { name: "Next month" }));
    fireEvent.click(date(/February 2,/));
    expect(datesCard().getByText("Jan 5, Jan 12, Jan 19, Jan 26, Feb 2")).toBeInTheDocument();
  });

  it("picks a run of dates with a mouse drag, and with Shift+click", () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.mouseDown(date(/January 8,/), { button: 0 });
    fireEvent.mouseEnter(date(/January 9,/));
    fireEvent.mouseEnter(date(/January 10,/));
    fireEvent.mouseUp(date(/January 10,/));
    expect(datesCard().getByText("Jan 8-10")).toBeInTheDocument();
    fireEvent.click(date(/January 14,/), { shiftKey: true });
    expect(datesCard().getByText("Jan 8-14")).toBeInTheDocument();
  });

  it("never offers a past date", () => {
    render(<StaffingTargetsEditor view={view({ today: "2030-01-09" })} />);
    expect(date(/January 8, past/)).toBeDisabled();
    expect(datesCard().getByRole("button", { name: "Previous month" })).toBeDisabled();
    fireEvent.click(datesCard().getByRole("button", { name: "Whole month" }));
    expect(datesCard().getByText("Jan 9-31")).toBeInTheDocument();
  });

  it("fills in the Sunday numbers for a holiday", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(date(/January 7,/));
    fireEvent.click(screen.getByRole("button", { name: "Use Sunday numbers" }));
    expect(dayRn()).toHaveValue("4");
    fireEvent.click(screen.getByRole("button", { name: "Save 1 date" }));
    await waitFor(() => expect(actions.setDateTargets).toHaveBeenCalled());
    // Monday's 5 RN and 3 aides become Sunday's 4 and 0; the rest already match.
    expect(actions.setDateTargets.mock.calls[0][0].cells).toEqual([
      { templateId: "d", role: "RN", count: 4 },
      { templateId: "d", role: "PSW", count: 0 },
    ]);
  });

  it("lists dates with their own numbers, folding identical ones, and edits or resets them", async () => {
    const o1 = view().overrides[0];
    render(<StaffingTargetsEditor view={view({ overrides: [o1, { ...o1, id: "o2", date: "2030-01-06" }] })} />);
    const row = datesCard().getByText("Jan 5-6").closest("li")!;
    expect(row).toHaveTextContent("Day RN 6 (usually 4)");
    expect(row).toHaveTextContent("Census 31 of 30 · Set by Sarah Chen");

    fireEvent.click(screen.getByRole("button", { name: "Edit Jan 5-6" }));
    expect(dayRn()).toHaveValue("6");
    expect(screen.getByLabelText(/Reason/)).toHaveValue("Census 31 of 30");

    fireEvent.click(screen.getByRole("button", { name: "Back to usual: Jan 5-6" }));
    await waitFor(() =>
      expect(actions.resetDateTargets).toHaveBeenCalledWith({
        departmentId: "dept-med",
        dates: ["2030-01-05", "2030-01-06"],
        expected: [seenSat, { ...seenSat, date: "2030-01-06" }],
      })
    );
  });
});

describe("StaffingTargetsEditor - shifts and history", () => {
  it("switches the department to 12-hour shifts", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    fireEvent.click(screen.getByRole("radio", { name: /12-hour shifts/ }));
    await waitFor(() =>
      expect(actions.setShiftPattern).toHaveBeenCalledWith({ departmentId: "dept-med", from: "EIGHT_HOUR", to: "TWELVE_HOUR" })
    );
  });

  it("saves new shift times and blocks a zero-length shift", async () => {
    render(<StaffingTargetsEditor view={view()} />);
    const shifts = screen.getByRole("region", { name: "Shifts" });
    const dayStart = within(shifts).getAllByLabelText("Starts")[0];
    const dayEnd = within(shifts).getAllByLabelText("Ends")[0];

    fireEvent.change(dayEnd, { target: { value: "420" } });
    expect(within(shifts).getByRole("alert")).toHaveTextContent("A shift can't start and end at the same time.");
    expect(within(shifts).getByRole("button", { name: "Save Day" })).toBeDisabled();

    fireEvent.change(dayStart, { target: { value: "450" } });
    fireEvent.change(dayEnd, { target: { value: "930" } });
    fireEvent.click(within(shifts).getByRole("button", { name: "Save Day" }));
    await waitFor(() =>
      expect(actions.updateShiftTemplate).toHaveBeenCalledWith({
        templateId: "d",
        before: { startMinute: 420, endMinute: 900, leadRequired: true },
        after: { startMinute: 450, endMinute: 930, leadRequired: true },
      })
    );
  });

  it("shows who changed what in the change history", () => {
    render(<StaffingTargetsEditor view={view()} />);
    const history = screen.getByRole("region", { name: "Change history" });
    expect(history).toHaveTextContent("Day RN, Weekdays: 4 → 5");
    expect(history).toHaveTextContent("Sarah Chen");
  });
});
