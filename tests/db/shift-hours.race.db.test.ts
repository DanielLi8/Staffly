import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { editShiftTime } from "@/app/actions/shifts";
import { postUncoveredHours } from "@/app/actions/uncovered-hours";
import { db } from "@/lib/db";
import { as, cleanup, createFixtures, createShift, freeSlotHours, ROUNDS, wins, type RaceFixtures } from "./race-helpers";

/** Changing the hours of a shift someone is on, and posting what that leaves uncovered. */

const HOUR = 3_600_000;
const plus = (d: Date, h: number) => new Date(d.getTime() + h * HOUR);
let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("shift-hours", 2);
});
afterAll(() => cleanup(f));

const assigned = (hoursAhead = freeSlotHours(), durationHours = 12) =>
  createShift(f, { status: "ASSIGNED", assignedWorkerId: f.workers[0].id, hoursAhead, durationHours });
const edit = (shift: { id: string; startsAt: Date; endsAt: Date }, change: Record<string, unknown>) =>
  as(f.sarah, () =>
    editShiftTime({
      shiftId: shift.id,
      startsAt: shift.startsAt,
      endsAt: shift.endsAt,
      expectedVersion: 0,
      reason: "LEFT_EARLY",
      ...change,
    })
  );

describe("editShiftTime on an assigned shift", () => {
  it("asks for a reason, and refuses hours that didn't change", async () => {
    const shift = await assigned();
    const endsAt = plus(shift.endsAt, -4);
    expect(await edit(shift, { endsAt, reason: undefined })).toMatchObject({ ok: false, fieldErrors: { reason: expect.any(String) } });
    expect(await edit(shift, { endsAt, reason: "OTHER" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
    expect(await edit(shift, {})).toMatchObject({ ok: false, fieldErrors: { endsAt: expect.any(String) } });
    expect(await db.shift.findUnique({ where: { id: shift.id } })).toMatchObject({ version: 0 });
  });

  it("logs why, tells the nurse without the note, and returns the uncovered hours", async () => {
    const shift = await assigned();
    const endsAt = plus(shift.endsAt, -4);
    expect(await edit(shift, { endsAt, reason: "EMERGENCY", note: "Private detail" })).toEqual({
      ok: true,
      uncovered: [{ startsAt: endsAt, endsAt: shift.endsAt }],
    });
    const log = await db.shiftActivity.findFirstOrThrow({ where: { shiftId: shift.id, action: "SHIFT_TIME_EDITED" } });
    expect(log.details).toContain("Reason: Left for an emergency: Private detail");
    const notes = await db.notification.findMany({ where: { shiftId: shift.id } });
    expect(notes).toMatchObject([{ userId: f.workers[0].id, type: "SHIFT_TIME_CHANGED" }]);
    expect(notes[0].message).not.toContain("Private");
  });

  it("refuses longer hours that overlap the nurse's next shift", async () => {
    const slot = freeSlotHours();
    const shift = await assigned(slot, 8);
    await assigned(slot + 10, 8);
    expect(await edit(shift, { endsAt: plus(shift.endsAt, 3), reason: "STAYED_LATE" })).toMatchObject({
      ok: false,
      fieldErrors: { endsAt: expect.stringContaining("Can't save these hours") },
    });
    expect(await db.shift.findUnique({ where: { id: shift.id } })).toMatchObject({ endsAt: shift.endsAt, version: 0 });
  });

  it("warns about a short rest and saves once it is confirmed; shorter hours never warn", async () => {
    const slot = freeSlotHours();
    const shift = await assigned(slot, 8);
    await assigned(slot + 16, 8);
    const longer = { endsAt: plus(shift.endsAt, 2), reason: "STAYED_LATE" };
    const refused = await edit(shift, longer);
    if (refused.ok || !refused.warnings) throw new Error("expected warnings");
    const confirmedWarnings = refused.warnings.map((w) => w.key);
    expect(await edit(shift, { ...longer, confirmedWarnings })).toEqual({ ok: true, uncovered: [] });
    const log = await db.shiftActivity.findFirstOrThrow({ where: { shiftId: shift.id } });
    expect(log.details).toContain("Confirmed despite");
    expect(await edit(shift, { endsAt: plus(shift.endsAt, -1), expectedVersion: 1 })).toMatchObject({ ok: true });
  });
});

describe("postUncoveredHours", () => {
  it("posts the hours once, however many schedulers press it, and leaves the nurse out of the callout", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const shift = await assigned();
      const endsAt = plus(shift.endsAt, -4);
      await edit(shift, { endsAt });
      const post = { shiftId: shift.id, startsAt: endsAt, endsAt: shift.endsAt };
      const results = await Promise.all([
        as(f.sarah, () => postUncoveredHours(post)),
        as(f.james, () => postUncoveredHours(post)),
      ]);
      expect(wins(results)).toBe(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ error: expect.stringContaining("already posted by") });
      const covers = await db.shift.findMany({
        where: { coversHoursOfId: shift.id },
        include: { outreachAttempts: true },
      });
      expect(covers).toMatchObject([{ status: "OPEN", startsAt: endsAt, endsAt: shift.endsAt, assignedWorkerId: null }]);
      const reached = new Set(covers[0].outreachAttempts.map((a) => a.userId));
      expect(reached.has(f.workers[0].id)).toBe(false);
      expect(reached.has(f.workers[1].id)).toBe(true);
    }
  });

  it("refuses hours the shift still has, and other roles", async () => {
    const shift = await assigned();
    const post = { shiftId: shift.id, startsAt: plus(shift.endsAt, -4), endsAt: shift.endsAt };
    expect(await as(f.sarah, () => postUncoveredHours(post))).toMatchObject({ ok: false });
    await expect(as(f.workers[0], () => postUncoveredHours(post))).rejects.toThrow("FORBIDDEN");
  });
});
