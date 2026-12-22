import { describe, it, expect } from "vitest";
import { readSeniorityList, type SeniorityStaff, type SheetCell } from "@/lib/staff/seniority-list";

function person(id: string, name: string, extra: Partial<SeniorityStaff> = {}): SeniorityStaff {
  return { id, name, email: `${id}@example.com`, employeeId: null, seniorityHours: null, active: true, ...extra };
}

const MARIA = person("maria", "Maria Santos", { employeeId: "00123" });
const DAVID = person("david", "David Kim", { seniorityHours: 900 });
const RENEE = person("renee", "Renée Roy");
const STAFF = [MARIA, DAVID, RENEE];

function read(rows: SheetCell[][], staff = STAFF) {
  const result = readSeniorityList(rows, staff);
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe("readSeniorityList", () => {
  it("matches by employee ID, email or name, most hours first", () => {
    const result = read([
      ["Employee #", "Email", "Name", "Seniority Hours"],
      [123, null, "M. Santos", 8000],
      [null, "DAVID@example.com", null, "12,345.5"],
      [null, null, "Roy,  Renee", 20],
    ]);
    expect(result.matches.map((m) => [m.userId, m.hours, m.matchedBy, m.previousHours])).toEqual([
      ["david", 12345.5, "email", 900],
      ["maria", 8000, "employee ID", null],
      ["renee", 20, "name", null],
    ]);
    expect(result.problems).toEqual([]);
    expect(result.missing).toEqual([]);
  });

  it("finds the heading row under a title, joins split names and ignores a totals line", () => {
    const result = read([
      ["Seniority as of December"],
      [],
      ["Last Name", "First Name", "Total Hours"],
      ["Kim", "David", 1000],
      [null, null, 1000],
    ]);
    expect(result.matches.map((m) => m.userId)).toEqual(["david"]);
    expect(result.missing.map((m) => m.userId)).toEqual(["maria", "renee"]);
  });

  it("reports, and never guesses at, rows it can't place", () => {
    const result = read(
      [
        ["Name", "Hours"],
        ["Sam Lee", 10],
        ["Nobody Here", 20],
        ["Maria Santos", "lots"],
        ["David Kim", 5],
        ["Kim, David", 6],
        ["Renee Roy", -1],
      ],
      [...STAFF, person("sam1", "Sam Lee"), person("sam2", "Sam Lee")]
    );
    expect(result.matches).toEqual([]);
    expect(result.problems.map((p) => [p.row, p.reason])).toEqual([
      [2, "More than one person has this name. Add their employee ID or email"],
      [3, "Nobody in Staffly matches"],
      [4, "The hours aren't a number"],
      [5, "Listed more than once"],
      [6, "Listed more than once"],
      [7, "The hours aren't a number"],
    ]);
  });

  it("won't match a name whose employee ID disagrees", () => {
    const result = read([
      ["ID", "Name", "Hours"],
      ["999", "Maria Santos", 10],
    ]);
    expect(result.matches).toEqual([]);
    expect(result.problems[0].reason).toContain("Employee ID 999 doesn't match");
  });

  it("doesn't list deactivated staff as missing", () => {
    const result = read([["Name", "Hours"], ["David Kim", 1]], [DAVID, person("gone", "Gone Person", { active: false })]);
    expect(result.missing).toEqual([]);
  });

  it("prefers the seniority column, and asks when two hours columns are equally likely", () => {
    expect(read([["Name", "Sick hours", "Seniority hours"], ["David Kim", 5, 700]]).matches[0].hours).toBe(700);
    expect(readSeniorityList([["Name", "Sick hours", "Worked hours"], ["David Kim", 5, 700]], STAFF)).toMatchObject({
      ok: false,
      error: expect.stringContaining("more than one hours column"),
    });
  });

  it("explains a sheet with no usable headings", () => {
    expect(readSeniorityList([["a", "b"], [1, 2]], STAFF)).toMatchObject({ ok: false });
    expect(readSeniorityList([], STAFF)).toMatchObject({ ok: false });
  });
});
