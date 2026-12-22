import { describe, it, expect } from "vitest";
import { SHIFT_ROLES, canonicalRoleLabel, roleAbbreviation } from "@/lib/shifts/roles";

describe("one name per role (QA: 'Registered Nurse (RN)' vs 'Registered Nurse')", () => {
  it("offers only plain names in the shift form", () => {
    for (const role of SHIFT_ROLES) expect(canonicalRoleLabel(role)).toBe(role);
    expect(SHIFT_ROLES).toContain("Registered Nurse");
  });

  it.each([
    ["Registered Nurse (RN)", "Registered Nurse"],
    ["Registered Practical Nurse (RPN)", "Registered Practical Nurse"],
    ["Certified Nursing Assistant (CNA) ", "Certified Nursing Assistant"],
    ["  Registered   Nurse ", "Registered Nurse"],
    ["Emergency MD", "Emergency MD"],
  ])("canonicalRoleLabel(%j) = %j", (input, expected) => {
    expect(canonicalRoleLabel(input)).toBe(expected);
  });

  it("keeps a parenthetical that is not a trailing abbreviation", () => {
    expect(canonicalRoleLabel("Nurse (night float) lead")).toBe("Nurse (night float) lead");
  });
});

describe("roleAbbreviation (SMS shrinking)", () => {
  it.each([
    ["Registered Nurse", "RN"],
    ["registered nurse", "RN"],
    ["Registered Nurse (RN)", "RN"],
    ["Registered Practical Nurse", "RPN"],
    ["Healthcare Aide", "HCA"],
    ["Personal Support Worker", "HCA"],
    ["Emergency MD", null],
  ])("%j -> %j", (input, expected) => {
    expect(roleAbbreviation(input)).toBe(expected);
  });
});
