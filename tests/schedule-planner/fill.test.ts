import { describe, expect, it } from "vitest";
import { fillFromRotation, templateWindow, type PlanPerson } from "@/lib/schedule-planner/fill";
import { SCHEDULE_POLICY } from "@/lib/schedule-rules";
import { dayKeysBetween } from "@/lib/timezone";

const D = { id: "d", code: "D", startMinute: 420, endMinute: 900 };
const N = { id: "n", code: "N", startMinute: 1380, endMinute: 420 };
const templates = new Map([D, N].map((t) => [t.id, t]));
const unit = { id: "med", name: "Medical/Surgical" };
const nurse: PlanPerson = { position: "Registered Nurse", departmentIds: ["med"], shifts: [], availability: [] };

// Two weeks from Sunday Oct 18, 2026, the first day of a pay period.
const dayKeys = dayKeysBetween("2026-10-18", "2026-10-31");
const TEN = [0, 1, 2, 4, 5, 8, 9, 10, 11, 12];
const fill = (over: Partial<Parameters<typeof fillFromRotation>[0]> = {}, days = TEN) =>
  fillFromRotation({
    rotation: { weeks: 2, startsOn: "2026-10-18", days: days.map((dayIndex) => ({ dayIndex, templateId: "d" })) },
    dayKeys,
    templates,
    person: nurse,
    kept: [],
    unit,
    now: new Date("2026-10-01T12:00:00Z"),
    policy: SCHEDULE_POLICY,
    ...over,
  });

describe("fillFromRotation", () => {
  it("places a full-time rotation, ten 8 h shifts in a pay period, in full", () => {
    const { placed, skipped } = fill();
    expect(placed).toHaveLength(10);
    expect(placed[0]).toEqual({ date: "2026-10-18", templateId: "d" });
    expect(skipped).toEqual([]);
  });

  it("leaves out the shift that would be overtime, and says why", () => {
    const { placed, skipped } = fill({}, [...TEN, 13]);
    expect(placed).toHaveLength(10);
    expect(skipped).toEqual([{ date: "2026-10-31", code: "D", message: expect.stringMatching(/75 h/) }]);
  });

  it("skips a day the person marked not available", () => {
    const availability = [{ ...templateWindow("2026-10-20", D), status: "UNAVAILABLE" as const }];
    const { placed, skipped } = fill({ person: { ...nurse, availability } });
    expect(placed.map((p) => p.date)).not.toContain("2026-10-20");
    expect(skipped).toEqual([{ date: "2026-10-20", code: "D", message: "Marked not available during this shift" }]);
  });

  it("keeps a hand-placed shift and drops the rotation shift that would follow it too soon", () => {
    const { placed, skipped } = fill({ kept: [{ id: "k", date: "2026-10-19", templateId: "n" }] });
    expect(placed.map((p) => p.date)).not.toContain("2026-10-19");
    expect(skipped.map((s) => s.date)).toEqual(["2026-10-20"]);
  });

  it("leaves days that have begun, and days already on the live schedule, alone without reporting them", () => {
    const shifts = [{ id: "s", ...templateWindow("2026-10-26", D), status: "ASSIGNED", departmentId: "med" }];
    const { placed, skipped } = fill({ now: new Date("2026-10-19T16:00:00Z"), person: { ...nurse, shifts } });
    expect(placed.map((p) => p.date)).toEqual([
      "2026-10-20", "2026-10-22", "2026-10-23", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30",
    ]);
    expect(skipped).toEqual([]);
  });

  it("doesn't ask for a reason when the rotation itself runs seven days", () => {
    expect(fill({}, [0, 1, 2, 3, 4, 5, 6]).placed).toHaveLength(7);
  });
});
