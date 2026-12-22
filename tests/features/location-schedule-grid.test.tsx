import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { LocationScheduleGrid, LocationScheduleMonthHeatmap } from "@/features/location-schedule/grid-view";
import { buildLocationScheduleGrid, openShiftsByDay, type GridShift } from "@/lib/location-schedule/grid";
import { buildNeedRows } from "@/lib/staffing/needs";
import { buildTargetBook } from "@/lib/staffing/targets";
import { dayKeyToLocalDate, hospitalInstant } from "@/lib/timezone";

const keys = ["2030-01-07", "2030-01-08"];
const days = keys.map(dayKeyToLocalDate);
const D = { id: "d", code: "D", label: "Day", startMinute: 420, endMinute: 900, sortOrder: 0 };

function shift(id: string, day: string, status: string, worker: string | null): GridShift {
  return {
    id,
    startsAt: hospitalInstant(day, 420),
    endsAt: hospitalInstant(day, 900),
    unit: "5C",
    roleNeeded: "Registered Nurse",
    status,
    assignedWorkerId: worker,
  };
}

const roster = [
  { userId: "ana", name: "Ana Reyes", position: "Registered Nurse", image: null, title: "RN" },
  { userId: "ben", name: "Ben Ito", position: "Registered Nurse", image: null, title: "RN" },
];
const assigned = [shift("a", "2030-01-07", "ASSIGNED", "ana"), shift("b", "2030-01-07", "SICK_CALL", "ben")];
const open = [shift("o", "2030-01-08", "OPEN", null)];
const needs = {
  templates: [D],
  rows: buildNeedRows({
    dayKeys: keys,
    templates: [D],
    roles: ["RN"],
    book: buildTargetBook(
      [
        { templateId: "d", dayOfWeek: "MON", role: "RN", count: 3 },
        { templateId: "d", dayOfWeek: "TUE", role: "RN", count: 2 },
      ],
      []
    ),
    shifts: [...assigned, ...open],
  }),
};

function renderWeek(today = "2030-01-08") {
  return render(
    <LocationScheduleGrid
      days={days}
      rows={buildLocationScheduleGrid(roster, assigned, days)}
      today={today}
      openByDay={openShiftsByDay(open, days)}
      needs={needs}
    />
  );
}

describe("LocationScheduleGrid", () => {
  it("marks today's column", () => {
    renderWeek();
    const today = document.querySelector('[aria-current="date"]');
    expect(today).toHaveTextContent("TodayJan 8");
    expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
  });

  it("keeps a shift's times together so they can't wrap as '07:00-' then '15:00'", () => {
    renderWeek();
    const times = screen.getAllByText("07:00-15:00");
    expect(times.length).toBeGreaterThan(0);
    times.forEach((t) => expect(t).toHaveClass("whitespace-nowrap"));
  });

  it("shows open shifts as a gap row, and a non-assigned status as not counted", () => {
    renderWeek();
    expect(screen.getByText("Open shifts")).toBeInTheDocument();
    expect(screen.getByText("Open, RN")).toBeInTheDocument();
    expect(screen.getByText("Sick call, not counted")).toBeInTheDocument();
  });

  it("counts only the assigned shift as scheduled, and open separately", () => {
    renderWeek();
    expect(screen.getByLabelText("Day RN: 1 scheduled of 3 needed")).toHaveTextContent("1/32 short");
    expect(screen.getByLabelText("Day RN: 0 scheduled of 2 needed, 1 open")).toHaveTextContent("2 short, 1 open");
  });
});

describe("LocationScheduleMonthHeatmap", () => {
  it("adds open and short totals per day and marks today", () => {
    render(
      <LocationScheduleMonthHeatmap
        days={days}
        rows={buildLocationScheduleGrid(roster, assigned, days)}
        today="2030-01-07"
        openByDay={openShiftsByDay(open, days)}
        needs={needs}
        dayHref={() => "#"}
      />
    );
    expect(document.querySelector('[aria-current="date"]')).toHaveTextContent("7");
    expect(screen.getByRole("link", { name: "1 open shift on January 8" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 short across all shifts on January 7" })).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: "2 short across all shifts on January 8" })).getByText("2"));
  });
});
