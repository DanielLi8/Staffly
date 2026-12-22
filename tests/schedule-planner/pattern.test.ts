import { describe, expect, it } from "vitest";
import { fillFromRotation } from "@/lib/schedule-planner/fill";
import { buildPattern, daysPresets, workingDaysOf } from "@/lib/schedule-planner/pattern";
import { validateFillRange, validateRotation } from "@/lib/schedule-planner/rotation";
import { SCHEDULE_POLICY } from "@/lib/schedule-rules";
import { TEMPLATE_PRESETS } from "@/lib/staffing/templates";
import { dayKeysBetween } from "@/lib/timezone";

const templates = new Map(TEMPLATE_PRESETS.map((t) => [t.code, { ...t, id: t.code }]));
const SUNDAY = "2026-10-18";

describe("built-in rotation templates", () => {
  it("is as short as it can be, and alternates weeks and shifts together", () => {
    const [weekdays, alternate] = daysPresets(480, 1);
    expect(buildPattern({ templateIds: ["D"], weeksEach: 4, days: weekdays.days })).toMatchObject({ weeks: 1 });
    expect(buildPattern({ templateIds: ["D"], weeksEach: 4, days: alternate.days })).toMatchObject({ weeks: 2 });
    const three = buildPattern({ templateIds: ["D", "E", "N"], weeksEach: 1, days: alternate.days })!;
    expect(three.weeks).toBe(6);
    expect(three.days.filter((d) => d.dayIndex >= 21 && d.dayIndex < 28).every((d) => d.templateId === "D")).toBe(true);
    expect(buildPattern({ templateIds: [], weeksEach: 1, days: weekdays.days })).toBeNull();
    expect(buildPattern({ templateIds: ["D", "E", "N"], weeksEach: 6, days: weekdays.days })).toBeNull();
  });

  it("reads the working days of weeks 1 and 2, repeating a one-week pattern", () => {
    expect(workingDaysOf([12, 1, 3], 2)).toEqual([[1, 3], [5]]);
    expect(workingDaysOf([1, 3], 1)).toEqual([[1, 3], [1, 3]]);
  });

  // The scheduler shouldn't pick a built-in template and be told half of it breaks a rule.
  it.each([
    ["D"], ["N"], ["D", "N"], ["D", "E", "N"], ["D12"], ["D12", "N12"],
  ].flatMap((ids) => daysPresets(ids[0].endsWith("12") ? 720 : 480, ids.length).map((p) => [ids.join(" then "), p.label, ids, p.days] as const)))(
    "%s, %s: every day fits the scheduling rules",
    (_ids, _label, ids, days) => {
      const pattern = { ...buildPattern({ templateIds: ids, weeksEach: 2, days })!, startsOn: SUNDAY };
      expect(validateRotation(pattern)).toBeNull();
      const { placed, skipped } = fillFromRotation({
        rotation: pattern,
        dayKeys: dayKeysBetween(SUNDAY, "2027-01-09"),
        templates,
        person: { position: "Registered Nurse", departmentIds: ["med"], shifts: [], availability: [] },
        kept: [],
        unit: { id: "med", name: "Medical/Surgical" },
        now: new Date("2026-10-01T12:00:00Z"),
        policy: SCHEDULE_POLICY,
      });
      expect(skipped).toEqual([]);
      expect(placed.length).toBeGreaterThan(20);
    }
  );
});

it("limits the days filled in one go", () => {
  expect(validateFillRange("2027-01-03", "2027-02-13", "2026-12-22")).toBeNull();
  expect(validateFillRange("2027-01-03", "2027-03-27", "2026-12-22")).toBeNull();
  expect(validateFillRange("2027-01-03", "2027-03-28", "2026-12-22")).toMatch(/12 weeks/);
  expect(validateFillRange("2027-01-03", "2027-01-02", "2026-12-22")).toMatch(/before/);
  expect(validateFillRange("2026-12-21", "2027-01-02", "2026-12-22")).toMatch(/past/);
  expect(validateFillRange("", "2027-01-02", "2026-12-22")).toMatch(/Pick/);
});
