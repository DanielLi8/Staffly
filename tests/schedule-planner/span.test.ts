import { describe, expect, it } from "vitest";
import { inPlan, planSpan } from "@/lib/schedule-planner/span";
import { dayKeysBetween } from "@/lib/timezone";

const plan = { firstMonth: "2027-01", lastMonth: "2027-02" };
const today = "2026-12-22";

describe("planSpan", () => {
  it("opens on the first pay period with a week or more of the draft in it", () => {
    expect(planSpan(plan, {}, today)).toMatchObject({ month: null, periodLink: "2026-12-27", prev: null, next: "2027-01-10" });
    // May 1, 2027 is the last day of the period from Apr 18.
    expect(planSpan({ firstMonth: "2027-05", lastMonth: "2027-05" }, {}, today)).toMatchObject({ periodLink: "2027-05-02", prev: "2027-04-18" });
    expect(planSpan(plan, {}, "2027-02-03").dayKeys).toContain("2027-02-03");
  });

  it("stops at the draft's ends, and ignores days outside it", () => {
    const first = planSpan(plan, { period: "2027-01-01" }, today);
    expect(first).toMatchObject({ prev: null, monthLink: "2027-01" });
    expect(first.dayKeys).toHaveLength(14);
    expect(first.dayKeys.filter((d) => inPlan(plan, d))).toEqual(dayKeysBetween("2027-01-01", "2027-01-09"));
    expect(planSpan(plan, { period: "2027-02-28" }, today).next).toBeNull();
    expect(planSpan(plan, { period: "2027-05-01" }, today).periodLink).toBe("2026-12-27");
    expect(planSpan(plan, { period: "junk", month: "2027-03" }, today).periodLink).toBe("2026-12-27");
  });

  it("shows a month as the overview, linking back to a period in it", () => {
    const month = planSpan(plan, { month: "2027-02" }, today);
    expect(month).toMatchObject({ month: "2027-02", label: "February 2027", prev: null, next: null });
    expect(month.dayKeys).toHaveLength(28);
    expect(planSpan(plan, { period: month.periodLink }, today).dayKeys).toContain("2027-02-07");
  });
});
