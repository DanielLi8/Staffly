import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { placeUnitShift, removeUnitShift, setUnitNeed } from "@/app/actions/unit-schedule";
import { loadUnitSchedule } from "@/lib/unit-schedule/load";
import { addDaysToKey, hospitalDate } from "@/lib/timezone";
import { as, cleanup, createFixtures, ROUNDS, wins, type RaceFixtures } from "./race-helpers";

/**
 * The unit schedule entry grid against real Postgres: two admins placing,
 * removing or re-counting at the same moment produce exactly one winner, and
 * the loser is told what happened.
 */

let f: RaceFixtures;
let tpl: Record<string, string>;
const today = hospitalDate(new Date());

beforeAll(async () => {
  f = await createFixtures("unit-schedule", 4);
  // A department created after the templates migration gets the default ones on first load.
  const view = await loadUnitSchedule(f.departmentId, today.slice(0, 7));
  tpl = Object.fromEntries(view!.templates.map((t) => [t.code, t.id]));
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { targetType: "Department", targetId: f.departmentId } });
  await cleanup(f);
  await db.$disconnect();
});

const place = (userId: string, date: string, code: string, reason: string | null = null) =>
  placeUnitShift({ departmentId: f.departmentId, userId, date, templateId: tpl[code], reason });

const placedFor = (userId: string, date: string) =>
  db.shift.findMany({
    where: { assignedWorkerId: userId, departmentId: f.departmentId, status: "ASSIGNED" },
    select: { id: true, startsAt: true },
  }).then((rows) => rows.filter((s) => hospitalDate(s.startsAt) === date));

describe("two admins put the same nurse on the same Day shift", () => {
  it("places it once; the other admin is told it is already there and who entered it", async () => {
    const nurse = f.workers[0];
    for (let round = 0; round < ROUNDS; round++) {
      // Three days apart: never short rest, a streak, or 75 h.
      const date = addDaysToKey(today, 3 + round * 3);
      const results = await Promise.all([
        as(f.sarah, () => place(nurse.id, date, "D")),
        as(f.james, () => place(nurse.id, date, "D")),
      ]);

      expect(wins(results)).toBe(1);
      const sarahWon = results[0].ok;
      const loser = results[sarahWon ? 1 : 0];
      expect(loser.ok).toBe(false);
      if (!loser.ok) {
        expect(loser.reason).toBe("BLOCKED");
        expect(loser.issues[0]).toMatch(/^Already on Day 07-15 .*\(entered by (Sarah|James) Race\)$/);
        expect(loser.issues[0]).toContain(`entered by ${(sarahWon ? f.sarah : f.james).name}`);
      }
      expect(await placedFor(nurse.id, date)).toHaveLength(1);
    }
  });
});

describe("two admins put one nurse on Day and on Evening the same day", () => {
  it("keeps one of them: the other is a back-to-back double, blocked while drafting", async () => {
    const nurse = f.workers[1];
    for (let round = 0; round < ROUNDS; round++) {
      const date = addDaysToKey(today, 3 + round * 3);
      const results = await Promise.all([
        as(f.sarah, () => place(nurse.id, date, "D")),
        as(f.james, () => place(nurse.id, date, "E")),
      ]);

      expect(wins(results)).toBe(1);
      const loser = results.find((r) => !r.ok)!;
      expect(loser).toMatchObject({ ok: false, reason: "BLOCKED" });
      expect(await placedFor(nurse.id, date)).toHaveLength(1);
    }
  });
});

describe("two admins take the same shift off the grid", () => {
  it("removes it once; the other admin is told who cancelled it", async () => {
    const nurse = f.workers[2];
    for (let round = 0; round < ROUNDS; round++) {
      const date = addDaysToKey(today, 3 + round * 3);
      const placed = await as(f.sarah, () => place(nurse.id, date, "D"));
      expect(placed.ok).toBe(true);
      if (!placed.ok) return;

      const input = { departmentId: f.departmentId, shiftId: placed.shift.id, version: placed.shift.version };
      const results = await Promise.all([
        as(f.sarah, () => removeUnitShift(input)),
        as(f.james, () => removeUnitShift(input)),
      ]);

      expect(wins(results)).toBe(1);
      const winner = results[0].ok ? f.sarah : f.james;
      const loser = results.find((r) => !r.ok)!;
      expect(loser.message).toBe(`This shift was just cancelled by ${winner.name}. The grid now shows the latest.`);
      const after = await db.shift.findUniqueOrThrow({ where: { id: placed.shift.id } });
      expect(after.status).toBe("CANCELLED");
      expect(after.version).toBe(placed.shift.version + 1);
      expect(await db.shiftActivity.count({ where: { shiftId: placed.shift.id, action: "SHIFT_CANCELLED" } })).toBe(1);
    }
  });
});

describe("two admins change the same day's needed number", () => {
  it("saves one; the other is refused as STALE instead of overwriting", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const date = addDaysToKey(today, 2 + round);
      const base = { templateId: tpl.D, date, role: "RN" as const, reason: null, expected: null };
      const results = await Promise.all([
        as(f.sarah, () => setUnitNeed({ ...base, count: 4 })),
        as(f.james, () => setUnitNeed({ ...base, count: 6 })),
      ]);

      expect(wins(results)).toBe(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, reason: "STALE" });
      const rows = await db.staffingTargetOverride.findMany({ where: { templateId: tpl.D, date, role: "RN" } });
      expect(rows.map((r) => r.count)).toEqual([results[0].ok ? 4 : 6]);
    }
  });
});

describe("placement rules", () => {
  it("asks for a reason on a 7th day in a row, then places it with the reason recorded", async () => {
    const nurse = f.workers[3];
    // Far enough out that no other test's shifts share the pay period.
    const start = addDaysToKey(today, 60);
    for (let d = 0; d < 6; d++) {
      const r = await as(f.sarah, () => place(nurse.id, addDaysToKey(start, d), "D"));
      expect(r.ok).toBe(true);
    }
    const seventh = addDaysToKey(start, 6);
    const ask = await as(f.sarah, () => place(nurse.id, seventh, "D"));
    expect(ask).toMatchObject({ ok: false, reason: "NEEDS_REASON", issues: ["Would be 7 days in a row"] });
    expect(await placedFor(nurse.id, seventh)).toHaveLength(0);

    const ok = await as(f.sarah, () => place(nurse.id, seventh, "D", "Holiday cover"));
    expect(ok.ok).toBe(true);
    const shift = await db.shift.findFirstOrThrow({
      where: { id: ok.ok ? ok.shift.id : "" },
      include: { activities: true },
    });
    expect(shift).toMatchObject({ status: "ASSIGNED", assignedWorkerId: nurse.id, smsCode: null, version: 0 });
    expect(shift.activities.map((a) => a.action)).toEqual(["UNIT_SCHEDULE_ENTERED"]);
    expect(shift.activities[0].details).toContain("Reason: Holiday cover");
    // No callout: nothing was opened for it.
    expect(await db.calloutCampaign.count({ where: { shiftId: shift.id } })).toBe(0);
  });

  it("refuses someone who isn't on the unit's roster, and a day already under way", async () => {
    const outsider = await db.user.create({
      data: { name: "Outsider Race", email: `outsider-${f.tag}@test.invalid`, password: "x", position: f.position },
    });
    try {
      const r = await as(f.sarah, () => place(outsider.id, addDaysToKey(today, 5), "D"));
      expect(r).toMatchObject({ ok: false, reason: "NOT_MEMBER" });
    } finally {
      await db.user.delete({ where: { id: outsider.id } });
    }

    const past = await as(f.sarah, () => place(f.workers[0].id, addDaysToKey(today, -1), "N"));
    expect(past).toMatchObject({ ok: false, reason: "BLOCKED", issues: ["This shift has already started"] });
  });

  it("refuses a deactivated roster member", async () => {
    const nurse = f.workers[3];
    const date = addDaysToKey(today, 40);
    await db.user.update({ where: { id: nurse.id }, data: { deactivatedAt: new Date() } });
    try {
      const r = await as(f.sarah, () => place(nurse.id, date, "D"));
      expect(r).toMatchObject({ ok: false, reason: "NOT_MEMBER" });
      expect(r.ok ? "" : r.message).toContain("deactivated");
      expect(await placedFor(nurse.id, date)).toEqual([]);
    } finally {
      await db.user.update({ where: { id: nurse.id }, data: { deactivatedAt: null } });
    }
  });

  it("is ADMIN-only", async () => {
    await expect(as(f.workers[0], () => place(f.workers[0].id, addDaysToKey(today, 5), "D"))).rejects.toThrow(
      "FORBIDDEN"
    );
  });
});
