import { describe, it, expect } from "vitest";
import {
  confirmedWarningsNote,
  evaluateAssignment,
  personWarningKey,
  schedulePolicyFor,
  unconfirmedWarnings,
  workloadCheck,
  type ScheduleContext,
  type ScheduleShift,
} from "@/lib/schedule-rules";
import { DAY, EVENING, NOW, candidate, everyOtherDay12h, shift } from "./fixtures";

function check(
  target: ReturnType<typeof candidate>,
  shifts: ScheduleShift[],
  context: ScheduleContext = "AWARD",
  minRestHours: number | null = null
) {
  return workloadCheck(
    evaluateAssignment({
      shift: target,
      person: { position: "Registered Nurse", shifts },
      now: NOW,
      context,
      policy: schedulePolicyFor({ minRestHours }),
    })
  );
}

describe("workloadCheck - the QA turnaround", () => {
  // David finished an Evening at 23:00 and was awarded the next morning's 07:00 Day.
  const evening = shift("eve", "2026-10-20", EVENING);
  const nextDay = candidate("2026-10-21", DAY);

  it.each<ScheduleContext>(["AWARD", "POST_PUBLISH_OVERRIDE"])("warns, never blocks, on an 8 h turnaround (%s)", (context) => {
    const result = check(nextDay, [evening], context);
    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual([
      {
        rule: "REST_GAP",
        message: "8 h rest after Evening 15-23 Tue Oct 20 - minimum is 12 h",
        key: "REST_GAP|8 h rest after Evening 15-23 Tue Oct 20 - minimum is 12 h",
      },
    ]);
  });

  it("warns the other way round too: a shift ending 8 h before their next one", () => {
    const result = check(candidate("2026-10-20", EVENING), [shift("day", "2026-10-21", DAY)]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "8 h rest before Day 07-15 Wed Oct 21 - minimum is 12 h",
    ]);
  });

  it("uses the hospital's minimum rest, not a fixed number", () => {
    expect(check(nextDay, [evening], "AWARD", 8).warnings).toEqual([]);
    expect(check(nextDay, [evening], "AWARD", 10).warnings[0].message).toBe(
      "8 h rest after Evening 15-23 Tue Oct 20 - minimum is 10 h"
    );
  });

  it("has no warnings with a full rest", () => {
    const result = check(candidate("2026-10-22", DAY), [evening]);
    expect(result).toMatchObject({ blocks: [], warnings: [] });
    expect(result.payType.payPeriod).toEqual({ label: "Oct 18-31", hoursBefore: 7.5, hoursAfter: 15, overtimeLine: 75 });
  });

  it("warns about a back-to-back double", () => {
    const result = check(candidate("2026-10-20", [23, 31]), [evening]);
    expect(result.warnings.map((w) => w.message)).toEqual(["Back-to-back double after Evening 15-23 Tue Oct 20"]);
    expect(result.payType.payType).toBe("OVERTIME");
  });
});

describe("workloadCheck - hours and blocks", () => {
  it("warns when the shift passes the 75 h pay-period line, capitalising the pay-type reason", () => {
    // 6 x 11.5 paid h = 69 h already; an 8 h Day (7.5 paid) makes 76.5.
    const result = check(candidate("2026-10-31", DAY), everyOtherDay12h(6));
    expect(result.warnings.map((w) => w.message)).toEqual(["Would reach 76.5 h of 75 h - pay period Oct 18-31"]);
    expect(result.payType).toMatchObject({ payType: "OVERTIME", overtimeHours: 1.5 });
  });

  it("warns about a seventh consecutive day", () => {
    const sixDays = ["18", "19", "20", "21", "22", "23"].map((d) => shift(`d${d}`, `2026-10-${d}`, DAY));
    const result = check(candidate("2026-10-24", DAY), sixDays);
    expect(result.warnings.map((w) => w.rule)).toContain("CONSECUTIVE_DAYS");
  });

  it("blocks a true overlap", () => {
    const result = check(candidate("2026-10-20", [11, 19]), [shift("s1", "2026-10-20", DAY)]);
    expect(result.blocks.map((b) => b.message)).toEqual(["Already on Day 07-15 Tue Oct 20"]);
  });

  it("leaves the other rules to their own paths", () => {
    const result = workloadCheck(
      evaluateAssignment({
        shift: candidate("2026-10-20", DAY),
        person: { position: null, shifts: [], departmentIds: ["elsewhere"] },
        now: NOW,
        context: "AWARD",
      })
    );
    expect(result).toMatchObject({ blocks: [], warnings: [] });
  });
});

describe("confirming warnings", () => {
  const evening = shift("eve", "2026-10-20", EVENING);
  const result = check(candidate("2026-10-21", DAY), [evening]);

  it("needs every warning's exact key", () => {
    expect(unconfirmedWarnings(result, [])).toHaveLength(1);
    expect(unconfirmedWarnings(result, result.warnings.map((w) => w.key))).toEqual([]);
  });

  it("does not carry a confirmation over to a different warning", () => {
    // Confirmed at 9 h rest; by the time of the award it is 8 h.
    expect(unconfirmedWarnings(result, ["REST_GAP|9 h rest after Evening 15-23 Tue Oct 20 - minimum is 12 h"])).toHaveLength(1);
  });

  it("keys a person's warning by who it is about", () => {
    const [warning] = result.warnings;
    expect(personWarningKey("u1", warning)).not.toBe(personWarningKey("u2", warning));
  });

  it("writes the confirmed warnings into one audit sentence", () => {
    expect(confirmedWarningsNote(result.warnings)).toBe(
      " Confirmed despite: 8 h rest after Evening 15-23 Tue Oct 20 - minimum is 12 h."
    );
    expect(confirmedWarningsNote([])).toBe("");
  });
});
