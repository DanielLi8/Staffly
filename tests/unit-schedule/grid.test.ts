import { describe, expect, it } from "vitest";
import { hospitalInstant } from "@/lib/timezone";
import { buildUnitRows, shiftCode, shiftsByMemberDay } from "@/lib/unit-schedule/grid";
import { addMonths, monthDayKeys, monthLabel, parseMonthKey } from "@/lib/unit-schedule/month";

const member = (name: string, position: string | null) => ({
  userId: name,
  name,
  position,
  title: "",
  isTeamLead: false,
});

describe("buildUnitRows", () => {
  it("groups RN, RPN, PSW, then everyone else, by name within each", () => {
    const rows = buildUnitRows([
      member("Zoe", "Registered Nurse"),
      member("Bea", "Personal Support Worker"),
      member("Cal", "Respiratory Therapist"),
      member("Ann", "Registered Practical Nurse"),
      member("Abe", "Registered Nurse"),
      member("Dee", null),
    ]);
    expect(rows.map((r) => `${r.role ?? "-"} ${r.member.name}`)).toEqual([
      "RN Abe",
      "RN Zoe",
      "RPN Ann",
      "PSW Bea",
      "- Cal",
      "- Dee",
    ]);
  });
});

describe("shiftsByMemberDay", () => {
  it("buckets each assigned shift under its person and the hospital day it starts", () => {
    const night = {
      id: "n",
      startsAt: hospitalInstant("2026-12-21", 1380),
      endsAt: hospitalInstant("2026-12-21", 1440 + 420),
      status: "ASSIGNED",
      roleNeeded: "RN",
      assignedWorkerId: "u1",
      version: 0,
    };
    const open = { ...night, id: "o", assignedWorkerId: null, status: "OPEN" };
    const map = shiftsByMemberDay([night, open]);
    expect(map.get("u1")?.get("2026-12-21")?.map((s) => s.id)).toEqual(["n"]);
    expect(map.get("u1")?.get("2026-12-22")).toBeUndefined();
    expect(map.size).toBe(1);
  });
});

describe("shiftCode", () => {
  const templates = [
    { code: "D", startMinute: 420, endMinute: 900 },
    { code: "N12", startMinute: 1140, endMinute: 420 },
  ];
  it("uses the template code for an exact match, else the hours", () => {
    const at = (start: number, end: number) => ({
      startsAt: hospitalInstant("2026-12-21", start),
      endsAt: hospitalInstant("2026-12-21", end),
    });
    expect(shiftCode(at(420, 900), templates)).toEqual({ code: "D", templateMatch: true });
    expect(shiftCode(at(1140, 1440 + 420), templates)).toEqual({ code: "N12", templateMatch: true });
    expect(shiftCode(at(420, 660), templates)).toEqual({ code: "07-11", templateMatch: false });
    expect(shiftCode(at(450, 660), templates)).toEqual({ code: "07:30-11", templateMatch: false });
  });
});

describe("month helpers", () => {
  it("parses ?month=, falling back to the current month", () => {
    expect(parseMonthKey("2027-02", "2026-12-20")).toBe("2027-02");
    expect(parseMonthKey("2027-13", "2026-12-20")).toBe("2026-12");
    expect(parseMonthKey(undefined, "2026-12-20")).toBe("2026-12");
  });

  it("steps across years and lists every day", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(monthDayKeys("2028-02")).toHaveLength(29);
    expect(monthDayKeys("2026-12")[30]).toBe("2026-12-31");
    expect(monthLabel("2026-12")).toBe("December 2026");
  });
});
