import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import {
  discardSchedulePlan,
  fillFromStaffRotation,
  getStaffRotation,
  placeDraftShift,
  publishSchedulePlan,
  removeDraftShift,
  saveStaffRotation,
  startSchedulePlan,
} from "@/app/actions/schedule-planner";
import { loadPlanner } from "@/lib/schedule-planner/load";
import { sundayOf } from "@/lib/schedule-planner/rotation";
import { hospitalDate, hospitalInstant } from "@/lib/timezone";
import { addMonths } from "@/lib/unit-schedule/month";
import { as, cleanup, createFixtures, wins, type RaceFixtures } from "./race-helpers";

/**
 * The schedule planner against real Postgres: a draft never touches the live
 * schedule, publishing creates it exactly once, and simultaneous edits have
 * one winner.
 */

let f: RaceFixtures;
let tpl: Record<string, string>;
const firstMonth = addMonths(hospitalDate(new Date()).slice(0, 7), 2);
const day = (n: number) => `${firstMonth}-${String(n).padStart(2, "0")}`;
const TEN = [0, 1, 2, 4, 5, 8, 9, 10, 11, 12];

beforeAll(async () => {
  f = await createFixtures("planner", 3);
  const view = await loadPlanner(f.departmentId, undefined);
  tpl = Object.fromEntries(view!.unit.templates.map((t) => [t.code, t.id]));
});

beforeEach(async () => {
  await db.schedulePlan.deleteMany({ where: { departmentId: f.departmentId } });
  await db.staffRotation.deleteMany({ where: { departmentId: f.departmentId } });
  await db.availability.deleteMany({ where: { userId: { in: f.workers.map((w) => w.id) } } });
  await db.notification.deleteMany({ where: { userId: { in: f.workers.map((w) => w.id) } } });
  await db.shiftSwapRequest.deleteMany({ where: { requesterId: { in: f.workers.map((w) => w.id) } } });
  await db.shift.deleteMany({ where: { departmentId: f.departmentId } });
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { targetId: { in: [f.departmentId, ...f.workers.map((w) => w.id)] } } });
  await cleanup(f);
  await db.$disconnect();
});

const start = () => startSchedulePlan({ departmentId: f.departmentId, firstMonth, months: 2 });
const rotate = (userId: string, dayIndexes = TEN, expectedVersion: number | null = null, code = "D") =>
  saveStaffRotation({
    departmentId: f.departmentId,
    userId,
    weeks: 2,
    startsOn: sundayOf(day(1)),
    days: dayIndexes.map((dayIndex) => ({ dayIndex, templateId: tpl[code] })),
    expectedVersion,
  });
const plan = () => db.schedulePlan.findFirstOrThrow({ where: { departmentId: f.departmentId }, include: { shifts: true } });
const place = async (userId: string, date: string, code: string, replacesId: string | null = null, reason: string | null = null) =>
  placeDraftShift({ departmentId: f.departmentId, planId: (await plan()).id, userId, date, templateId: tpl[code], replacesId, reason });
const liveShifts = () => db.shift.findMany({ where: { departmentId: f.departmentId }, include: { activities: true } });

describe("building a draft", () => {
  it("fills rotations in, adds part-timers, and leaves the live schedule alone until published", async () => {
    const [full, part] = f.workers;
    expect((await as(f.sarah, () => rotate(full.id))).ok).toBe(true);
    const started = await as(f.sarah, start);
    expect(started).toMatchObject({ ok: true, skipped: [] });

    const drafted = (await plan()).shifts;
    expect(drafted.length).toBeGreaterThan(35);
    expect(drafted.every((s) => s.userId === full.id && s.fromRotation)).toBe(true);

    expect(await as(f.sarah, () => place(part.id, day(10), "E"))).toMatchObject({ ok: true });
    expect(await as(f.sarah, () => place(part.id, day(11), "D"))).toMatchObject({ ok: false, reason: "BLOCKED" });
    expect(await liveShifts()).toEqual([]);
    expect(await db.notification.count({ where: { userId: { in: [full.id, part.id] } } })).toBe(0);

    const { id: planId } = await plan();
    const published = await as(f.sarah, () => publishSchedulePlan({ departmentId: f.departmentId, planId }));
    expect(published).toMatchObject({ ok: true });
    const live = await liveShifts();
    expect(live).toHaveLength(drafted.length + 1);
    expect(live.every((s) => s.status === "ASSIGNED" && s.activities[0].action === "SCHEDULE_PUBLISHED")).toBe(true);
    const evening = live.find((s) => s.assignedWorkerId === part.id)!;
    expect(evening.startsAt).toEqual(hospitalInstant(day(10), 15 * 60));
    expect(evening.roleNeeded).toBe(f.position);
    const notes = await db.notification.findMany({ where: { userId: part.id } });
    expect(notes).toMatchObject([{ type: "SCHEDULE_POSTED", message: expect.stringContaining("You have 1 shift.") }]);
  });

  it("redraws one person's rotation shifts when it changes, keeping what was added by hand", async () => {
    const [w] = f.workers;
    await as(f.sarah, () => rotate(w.id, [1]));
    await as(f.sarah, start);
    const added = await as(f.sarah, () => place(w.id, day(20), "D"));
    const wasThere = (await plan()).shifts.filter((s) => s.fromRotation);
    expect(wasThere.length).toBeGreaterThan(2);

    expect(await as(f.sarah, () => rotate(w.id, [], 0))).toMatchObject({ ok: true });
    expect(await db.staffRotation.count({ where: { userId: w.id } })).toBe(0);
    expect((await plan()).shifts.map((s) => s.id)).toEqual(added.ok ? [added.shift.id] : []);
  });

  it("changes a day's shift in place and refuses an edit made from an old view", async () => {
    const [w] = f.workers;
    await as(f.sarah, start);
    const first = await as(f.sarah, () => place(w.id, day(5), "D"));
    if (!first.ok) throw new Error(first.message);
    expect(await as(f.james, () => place(w.id, day(5), "N", first.shift.id))).toMatchObject({ ok: true });
    expect(await as(f.sarah, () => place(w.id, day(5), "E", first.shift.id))).toMatchObject({ ok: false, reason: "STALE" });
    const p = await plan();
    expect(p.shifts.map((s) => s.templateId)).toEqual([tpl.N]);
    expect(
      await as(f.sarah, () => removeDraftShift({ departmentId: f.departmentId, planId: p.id, id: first.shift.id }))
    ).toMatchObject({ ok: false });
  });
});

describe("publishing", () => {
  it("publishes nothing when a shift no longer fits, and names it", async () => {
    const [a, b] = f.workers;
    await as(f.sarah, start);
    await as(f.sarah, () => place(a.id, day(5), "D"));
    await as(f.sarah, () => place(b.id, day(5), "D"));
    await db.availability.create({
      data: { userId: b.id, startsAt: hospitalInstant(day(5)), endsAt: hospitalInstant(day(6)), status: "UNAVAILABLE" },
    });
    const p = await plan();
    const result = await as(f.sarah, () => publishSchedulePlan({ departmentId: f.departmentId, planId: p.id }));
    expect(result).toMatchObject({
      ok: false,
      conflicts: [{ userId: b.id, date: day(5), code: "D", message: "Marked not available during this shift" }],
    });
    expect(await liveShifts()).toEqual([]);
    expect((await plan()).status).toBe("DRAFT");
  });

  it("two admins publishing at once create the schedule once", async () => {
    await as(f.sarah, start);
    await as(f.sarah, () => place(f.workers[0].id, day(5), "D"));
    const input = { departmentId: f.departmentId, planId: (await plan()).id };
    const results = await Promise.all([
      as(f.sarah, () => publishSchedulePlan(input)),
      as(f.james, () => publishSchedulePlan(input)),
    ]);
    expect(wins(results)).toBe(1);
    expect(await liveShifts()).toHaveLength(1);
    expect(await as(f.sarah, () => discardSchedulePlan(input))).toMatchObject({ ok: false });
  });
});

describe("two admins at once", () => {
  it("start one draft, not two", async () => {
    const results = await Promise.all([as(f.sarah, start), as(f.james, start)]);
    expect(wins(results)).toBe(1);
    expect(await db.schedulePlan.count({ where: { departmentId: f.departmentId } })).toBe(1);
  });

  it("save one rotation; the other is told it changed", async () => {
    const [w] = f.workers;
    const results = await Promise.all([as(f.sarah, () => rotate(w.id, [1])), as(f.james, () => rotate(w.id, [2]))]);
    expect(wins(results)).toBe(1);
    expect(results.find((r) => !r.ok)!.message).toMatch(/just changed by someone else/);
  });

  it("place one shift in the same cell", async () => {
    const [w] = f.workers;
    await as(f.sarah, start);
    const results = await Promise.all([as(f.sarah, () => place(w.id, day(5), "D")), as(f.james, () => place(w.id, day(5), "E"))]);
    expect(wins(results)).toBe(1);
    expect((await plan()).shifts).toHaveLength(1);
  });
});

describe("filling the live schedule from a rotation", () => {
  const fill = (userId: string, from = day(1), to = day(28)) =>
    fillFromStaffRotation({ departmentId: f.departmentId, userId, from, to });

  it("adds every shift in the range once, leaves shifts already there, and reports days that don't fit", async () => {
    const [w] = f.workers;
    expect(await as(f.sarah, () => fill(w.id))).toMatchObject({ ok: false, message: expect.stringContaining("doesn't have a rotation") });
    await as(f.sarah, () => rotate(w.id));
    expect((await as(f.sarah, () => getStaffRotation({ departmentId: f.departmentId, userId: w.id })))?.rotation?.days).toHaveLength(10);
    await db.availability.create({
      data: { userId: w.id, startsAt: hospitalInstant(day(1)), endsAt: hospitalInstant(day(8)), status: "UNAVAILABLE" },
    });

    const first = await as(f.sarah, () => fill(w.id));
    if (!first.ok) throw new Error(first.message);
    expect(first.skipped.length).toBeGreaterThan(0);
    expect(first.skipped.every((s) => s.date <= day(7) && s.message.includes("not available"))).toBe(true);
    const live = await liveShifts();
    expect(live.length + first.skipped.length).toBe(20);
    expect(live.every((s) => s.status === "ASSIGNED" && s.activities[0].action === "ROTATION_FILLED")).toBe(true);
    expect(await db.notification.count({ where: { userId: w.id } })).toBe(0);

    expect(await as(f.sarah, () => fill(w.id))).toMatchObject({ ok: true, message: expect.stringMatching(/^No shifts were added/) });
    expect(await liveShifts()).toHaveLength(live.length);
  });

  it("doesn't hand back a day they called in sick for or gave away", async () => {
    const [w, other] = f.workers;
    await as(f.sarah, () => rotate(w.id));
    await as(f.sarah, () => fill(w.id));
    const [sick, gave, ...rest] = (await liveShifts()).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    await db.shift.update({ where: { id: sick.id }, data: { status: "SICK_CALL", assignedWorkerId: null } });
    await db.sickCall.create({ data: { shiftId: sick.id, workerId: w.id, recordedById: f.sarah.id } });
    await db.shift.update({ where: { id: gave.id }, data: { assignedWorkerId: other.id } });
    await db.shiftSwapRequest.create({
      data: { requesterId: w.id, targetUserId: other.id, giveShiftId: gave.id, kind: "GIVEAWAY", status: "APPROVED" },
    });
    const again = await as(f.sarah, () => fill(w.id));
    expect(again.ok && again.skipped.map((s) => s.date)).toEqual([sick, gave].map((s) => hospitalDate(s.startsAt)));
    expect(await db.shift.count({ where: { departmentId: f.departmentId, assignedWorkerId: w.id } })).toBe(rest.length);
  });

  it("refuses days being built as a draft", async () => {
    const [w] = f.workers;
    await as(f.sarah, () => rotate(w.id));
    await as(f.sarah, start);
    expect(await as(f.sarah, () => fill(w.id))).toMatchObject({ ok: false, message: expect.stringContaining("draft") });
    expect(await liveShifts()).toEqual([]);
  });

  it("two admins filling the same person at once add each shift once", async () => {
    const [w] = f.workers;
    await as(f.sarah, () => rotate(w.id));
    const results = await Promise.all([as(f.sarah, () => fill(w.id)), as(f.james, () => fill(w.id))]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await liveShifts()).toHaveLength(20);
  });
});

it("staff can't use any of it", async () => {
  const [w] = f.workers;
  await expect(as(w, start)).rejects.toThrow("FORBIDDEN");
  await expect(as(w, () => rotate(w.id))).rejects.toThrow("FORBIDDEN");
});
