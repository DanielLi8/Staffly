import { describe, expect, it } from "vitest";
import { disciplineMismatch, sameDiscipline } from "@/lib/shift-swap/discipline";

describe("sameDiscipline", () => {
  it.each([
    ["Registered Nurse", "Registered Nurse", true],
    ["Registered Nurse (RN)", "registered  nurse", true],
    ["Registered Nurse", "Registered Practical Nurse", false],
    ["Registered Nurse", "Personal Support Worker", false],
    ["Registered Nurse", null, false],
    [null, null, false],
    ["", "", false],
  ])("%s and %s: %s", (a, b, expected) => {
    expect(sameDiscipline(a, b)).toBe(expected);
  });
});

it("names both people and roles when they don't match", () => {
  expect(
    disciplineMismatch({ name: "Maria", position: "Registered Nurse" }, { name: "Thomas", position: null })
  ).toBe("Swaps and giveaways must stay within one role: Maria (Registered Nurse), Thomas (no position recorded).");
});
