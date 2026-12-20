import { describe, expect, it } from "vitest";
import { hospitalInstant } from "@/lib/timezone";
import { buildTargetBook } from "@/lib/staffing/targets";
import {
  buildNeedRows,
  needStatus,
  rolesToShow,
  shiftCountKind,
  shiftMatchesTemplate,
  templateForShift,
  type NeedsShift,
} from "@/lib/staffing/needs";

const D = { id: "d", code: "D", label: "Day", startMinute: 420, endMinute: 900, sortOrder: 0 };
const E = { id: "e", code: "E", label: "Evening", startMinute: 900, endMinute: 1380, sortOrder: 1 };
const N = { id: "n", code: "N", label: "Night", startMinute: 1380, endMinute: 420, sortOrder: 2 };
const EIGHT = [D, E, N];
const D12 = { id: "d12", code: "D12", label: "Day", startMinute: 420, endMinute: 1140, sortOrder: 0 };
const N12 = { id: "n12", code: "N12", label: "Night", startMinute: 1140, endMinute: 420, sortOrder: 1 };

function shift(day: string, start: number, end: number, extra: Partial<NeedsShift> = {}): NeedsShift {
  return {
    startsAt: hospitalInstant(day, start),
    endsAt: hospitalInstant(day, end <= start ? end + 1440 : end),
    status: "ASSIGNED",
    roleNeeded: "Registered Nurse",
    assignedWorkerId: "u1",
    ...extra,
  };
}

describe("shiftCountKind", () => {
  it("counts only an assigned shift with an assignee as scheduled, and OPEN as open", () => {
    expect(shiftCountKind({ status: "ASSIGNED", assignedWorkerId: "u" })).toBe("SCHEDULED");
    expect(shiftCountKind({ status: "ASSIGNED", assignedWorkerId: null })).toBe("NONE");
    expect(shiftCountKind({ status: "OPEN", assignedWorkerId: null })).toBe("OPEN");
    expect(shiftCountKind({ status: "CANCELLED", assignedWorkerId: "u" })).toBe("NONE");
    expect(shiftCountKind({ status: "CLOSED", assignedWorkerId: "u" })).toBe("NONE");
  });

  it("does not count a status it has never heard of (e.g. a future SICK_CALL) as scheduled", () => {
    expect(shiftCountKind({ status: "SICK_CALL", assignedWorkerId: "u" })).toBe("NONE");
  });
});

describe("templateForShift", () => {
  it("matches the exact template", () => {
    expect(templateForShift(shift("2026-12-21", 420, 900), EIGHT)).toBe(D);
    expect(templateForShift(shift("2026-12-21", 900, 1380), EIGHT)).toBe(E);
    expect(templateForShift(shift("2026-12-21", 1380, 420), EIGHT)).toBe(N);
  });

  it("puts a 12 h shift in an 8 h unit under the shift it mostly covers", () => {
    expect(templateForShift(shift("2026-12-21", 420, 1140), EIGHT)).toBe(D);
    expect(templateForShift(shift("2026-12-21", 1140, 420), EIGHT)).toBe(N);
  });

  it("puts an 8 h shift in a 12 h unit under the matching 12 h shift", () => {
    expect(templateForShift(shift("2026-12-21", 1380, 420), [D12, N12])).toBe(N12);
    expect(templateForShift(shift("2026-12-21", 900, 1380), [D12, N12])).toBe(D12);
  });

  it("reaches the evening-before night template for an early-morning start", () => {
    expect(templateForShift(shift("2026-12-21", 60, 360), EIGHT)).toBe(N);
  });

  it("is null when nothing overlaps", () => {
    expect(templateForShift(shift("2026-12-21", 420, 900), [E])).toBeNull();
  });
});

describe("shiftMatchesTemplate", () => {
  it("needs both clock times to match", () => {
    expect(shiftMatchesTemplate(shift("2026-12-21", 1380, 420), N)).toBe(true);
    expect(shiftMatchesTemplate(shift("2026-12-21", 420, 840), D)).toBe(false);
  });

  it("still matches the fall-back night, which is 9 h long", () => {
    expect(shiftMatchesTemplate(shift("2026-10-31", 1380, 420), N)).toBe(true);
  });
});

describe("needStatus", () => {
  it("is short, met, over, or nothing to show", () => {
    expect(needStatus({ needed: 5, scheduled: 3 })).toBe("SHORT");
    expect(needStatus({ needed: 3, scheduled: 3 })).toBe("MET");
    expect(needStatus({ needed: 2, scheduled: 3 })).toBe("OVER");
    expect(needStatus({ needed: 0, scheduled: 0 })).toBe("NONE");
  });
});

describe("buildNeedRows", () => {
  const book = buildTargetBook(
    [
      { templateId: "d", dayOfWeek: "MON", role: "RN", count: 5 },
      { templateId: "d", dayOfWeek: "MON", role: "RPN", count: 2 },
    ],
    [{ templateId: "d", date: "2026-12-22", role: "RN", count: 6 }]
  );

  it("pairs each day's target with what is scheduled, by template and role", () => {
    const rows = buildNeedRows({
      dayKeys: ["2026-12-21", "2026-12-22"],
      templates: EIGHT,
      roles: ["RN", "RPN"],
      book,
      shifts: [
        shift("2026-12-21", 420, 900),
        shift("2026-12-21", 420, 900, { assignedWorkerId: "u2" }),
        shift("2026-12-21", 420, 900, { roleNeeded: "Registered Practical Nurse" }),
        shift("2026-12-21", 420, 900, { status: "OPEN", assignedWorkerId: null }),
        shift("2026-12-21", 420, 900, { status: "CANCELLED" }),
        shift("2026-12-21", 420, 900, { status: "SICK_CALL" }),
        shift("2026-12-21", 420, 900, { roleNeeded: "Respiratory Therapist" }),
        shift("2026-12-21", 1380, 420),
      ],
    });
    const cell = (tpl: string, role: string, day: string) =>
      rows.find((r) => r.template.id === tpl && r.role === role)!.cells.get(day)!;

    expect(rows.map((r) => `${r.template.code}:${r.role}`)).toEqual(["D:RN", "D:RPN", "E:RN", "E:RPN", "N:RN", "N:RPN"]);
    expect(cell("d", "RN", "2026-12-21")).toEqual({
      needed: 5,
      usual: 5,
      overridden: false,
      overrideCount: null,
      scheduled: 2,
      open: 1,
    });
    expect(cell("d", "RPN", "2026-12-21")).toMatchObject({ needed: 2, scheduled: 1 });
    expect(cell("n", "RN", "2026-12-21")).toMatchObject({ needed: 0, scheduled: 1 });
    // Tuesday has no weekly row, but the date override wins.
    expect(cell("d", "RN", "2026-12-22")).toMatchObject({ needed: 6, usual: 0, overridden: true, overrideCount: 6 });
  });

  it("shows RN and RPN always, and PSW only when the unit uses it", () => {
    const rows = buildNeedRows({
      dayKeys: ["2026-12-21"],
      templates: [D],
      roles: ["RN", "RPN", "PSW"],
      book: buildTargetBook([], []),
      shifts: [],
    });
    expect(rolesToShow(rows)).toEqual(["RN", "RPN"]);
    const withPsw = buildNeedRows({
      dayKeys: ["2026-12-21"],
      templates: [D],
      roles: ["RN", "RPN", "PSW"],
      book: buildTargetBook([{ templateId: "d", dayOfWeek: "MON", role: "PSW", count: 2 }], []),
      shifts: [],
    });
    expect(rolesToShow(withPsw)).toEqual(["RN", "RPN", "PSW"]);
  });
});
