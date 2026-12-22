import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { assignWorker } from "@/app/actions/shifts";
import { approveShiftSwapRequest } from "@/app/actions/shift-swap-approvals";
import { personWarningKey } from "@/lib/schedule-rules";
import {
  as,
  cleanup,
  createFixtures,
  createShift,
  freeSlotHours,
  ROUNDS,
  wins,
  type RaceFixtures,
} from "./race-helpers";

/**
 * Rest and hours on the paths that put a person on a shift (award, giveaway
 * approval), against real Postgres. The QA case: a nurse finishing at 23:00
 * given the 07:00 the next morning, an 8 h turnaround, with nobody warned.
 *
 * Each of two writes can be fine on its own and only the pair makes the short
 * turnaround, so the races check the per-person schedule lock: the second
 * write must see the first and stop for confirmation, never both land unwarned.
 */

let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("workload");
});

afterAll(async () => {
  await cleanup(f);
  await db.$disconnect();
});

/** An 8 h evening and, 8 h after it ends, an 8 h day: the 23:00 -> 07:00 turnaround. */
async function turnaroundPair(opts: { eveningFor?: string } = {}) {
  const base = freeSlotHours();
  const evening = await createShift(f, {
    hoursAhead: base,
    durationHours: 8,
    ...(opts.eveningFor ? { status: "ASSIGNED" as const, assignedWorkerId: opts.eveningFor } : {}),
  });
  const day = await createShift(f, { hoursAhead: base + 16, durationHours: 8 });
  return { evening, day };
}

async function bid(shiftId: string, workerId: string) {
  await db.shiftBid.create({ data: { shiftId, workerId } });
}

describe("awarding into a short turnaround", () => {
  it("is refused until the admin confirms the warning, then lands with it on record", async () => {
    const [david] = f.workers;
    const { day } = await turnaroundPair({ eveningFor: david.id });
    await bid(day.id, david.id);

    const first = await as(f.sarah, () => assignWorker(day.id, david.id));
    expect(first).toMatchObject({ ok: false, warnings: [{ rule: "REST_GAP", message: expect.stringMatching(/^8 h rest after /) }] });
    const untouched = await db.shift.findUniqueOrThrow({ where: { id: day.id }, include: { bids: true } });
    expect(untouched).toMatchObject({ status: "OPEN", assignedWorkerId: null, version: day.version });
    expect(untouched.bids.map((b) => b.status)).toEqual(["PENDING"]);

    const warnings = first.ok ? [] : first.warnings!;
    const second = await as(f.sarah, () => assignWorker(day.id, david.id, warnings.map((w) => w.key)));
    expect(second).toEqual({ ok: true });

    const activity = await db.shiftActivity.findFirstOrThrow({ where: { shiftId: day.id, action: "WORKER_ASSIGNED" } });
    expect(activity.details).toBe(`Assigned to ${david.name}. Confirmed despite: ${warnings[0].message}. Paid as overtime (${warnings[0].message}).`);
    const note = await db.notification.findFirstOrThrow({ where: { shiftId: day.id, userId: david.id, type: "BID_SELECTED" } });
    expect(note.message).toContain(`Heads up: ${warnings[0].message}.`);
  });

  it("pays overtime as straight time only when the worker agreed, and keeps the record", async () => {
    const [, , nurse] = f.workers;
    const { day } = await turnaroundPair({ eveningFor: nurse.id });
    await bid(day.id, nurse.id);
    const first = await as(f.sarah, () => assignWorker(day.id, nurse.id));
    const keys = first.ok ? [] : first.warnings!.map((w) => w.key);

    const refused = await as(f.sarah, () => assignWorker(day.id, nurse.id, keys, true));
    expect(refused).toEqual({ ok: false, error: expect.stringContaining("hasn't agreed to work this shift at straight time") });
    expect((await db.shift.findUniqueOrThrow({ where: { id: day.id } })).status).toBe("OPEN");

    await db.shiftBid.updateMany({ where: { shiftId: day.id, workerId: nurse.id }, data: { straightTimeAgreedAt: new Date() } });
    expect(await as(f.sarah, () => assignWorker(day.id, nurse.id, keys, true))).toEqual({ ok: true });
    const awarded = await db.shiftBid.findFirstOrThrow({ where: { shiftId: day.id, workerId: nurse.id } });
    expect(awarded).toMatchObject({ status: "SELECTED", awardedPayType: "STRAIGHT" });
    const activity = await db.shiftActivity.findFirstOrThrow({ where: { shiftId: day.id, action: "WORKER_ASSIGNED" } });
    expect(activity.details).toMatch(/Paid at straight time instead of overtime \(8 h rest after .*\): Worker C Race agreed to this on /);
  });

  it("never awards a true overlap, confirmed or not", async () => {
    const [david] = f.workers;
    const base = freeSlotHours();
    await createShift(f, { hoursAhead: base, status: "ASSIGNED", assignedWorkerId: david.id });
    const overlapping = await createShift(f, { hoursAhead: base + 4 });
    await bid(overlapping.id, david.id);

    const result = await as(f.sarah, () => assignWorker(overlapping.id, david.id, ["anything"]));
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Can't award this shift: Already on /) });
    expect((await db.shift.findUniqueOrThrow({ where: { id: overlapping.id } })).status).toBe("OPEN");
  });
});

describe("two admins award one worker the two halves of a turnaround at once", () => {
  it("lands one; the other is stopped with the warning, never both unwarned", async () => {
    const [, maria] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const { evening, day } = await turnaroundPair();
      await bid(evening.id, maria.id);
      await bid(day.id, maria.id);

      const results = await Promise.all([
        as(f.sarah, () => assignWorker(evening.id, maria.id)),
        as(f.james, () => assignWorker(day.id, maria.id)),
      ]);

      expect(wins(results)).toBe(1);
      const loser = results.find((r) => !r.ok)!;
      expect(loser).toMatchObject({ ok: false, warnings: [{ rule: "REST_GAP" }] });
      const assigned = await db.shift.count({
        where: { id: { in: [evening.id, day.id] }, assignedWorkerId: maria.id, status: "ASSIGNED" },
      });
      expect(assigned).toBe(1);
    }
  });
});

describe("an award and a giveaway approval give one worker a turnaround at once", () => {
  it("lands one; the other is stopped with the warning", async () => {
    const [aisha, maria] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      // Maria gives her evening to Aisha while Aisha is also being awarded the next morning.
      const { evening, day } = await turnaroundPair({ eveningFor: maria.id });
      await bid(day.id, aisha.id);
      const giveaway = await db.shiftSwapRequest.create({
        data: {
          requesterId: maria.id,
          giveShiftId: evening.id,
          kind: "GIVEAWAY",
          targetUserId: aisha.id,
          status: "PENDING_APPROVAL",
          respondedAt: new Date(),
        },
      });

      const [approval, award] = await Promise.all([
        as(f.sarah, () => approveShiftSwapRequest(giveaway.id)),
        as(f.james, () => assignWorker(day.id, aisha.id)),
      ]);

      expect(wins([approval, award])).toBe(1);
      const [eveningAfter, dayAfter] = await Promise.all([
        db.shift.findUniqueOrThrow({ where: { id: evening.id } }),
        db.shift.findUniqueOrThrow({ where: { id: day.id } }),
      ]);
      if (approval.ok) {
        expect(award).toMatchObject({ ok: false, warnings: [{ rule: "REST_GAP" }] });
        expect(eveningAfter.assignedWorkerId).toBe(aisha.id);
        expect(dayAfter.status).toBe("OPEN");
      } else {
        expect(approval).toMatchObject({
          ok: false,
          receivers: [{ userId: aisha.id, check: { warnings: [{ rule: "REST_GAP" }] } }],
        });
        expect(eveningAfter.assignedWorkerId).toBe(maria.id);
        expect(dayAfter.assignedWorkerId).toBe(aisha.id);
        expect((await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: giveaway.id } })).status).toBe(
          "PENDING_APPROVAL"
        );
      }
    }
  });
});

describe("approving a giveaway into a short turnaround", () => {
  it("is refused until confirmed, then records the warning on the shift", async () => {
    const [aisha, maria] = f.workers;
    // Aisha already works the next morning; Maria gives her the evening before.
    const { evening, day } = await turnaroundPair({ eveningFor: maria.id });
    await db.shift.update({ where: { id: day.id }, data: { status: "ASSIGNED", assignedWorkerId: aisha.id } });
    const giveaway = await db.shiftSwapRequest.create({
      data: {
        requesterId: maria.id,
        giveShiftId: evening.id,
        kind: "GIVEAWAY",
        targetUserId: aisha.id,
        status: "PENDING_APPROVAL",
        respondedAt: new Date(),
      },
    });

    const first = await as(f.sarah, () => approveShiftSwapRequest(giveaway.id));
    expect(first).toMatchObject({
      ok: false,
      receivers: [{ userId: aisha.id, check: { warnings: [{ message: expect.stringMatching(/^8 h rest before /) }] } }],
    });
    expect((await db.shift.findUniqueOrThrow({ where: { id: evening.id } })).assignedWorkerId).toBe(maria.id);

    const receivers = first.ok ? [] : first.receivers!;
    const keys = receivers.flatMap((r) => r.check.warnings.map((w) => personWarningKey(r.userId, w)));
    expect(await as(f.sarah, () => approveShiftSwapRequest(giveaway.id, keys))).toEqual({ ok: true });

    expect((await db.shift.findUniqueOrThrow({ where: { id: evening.id } })).assignedWorkerId).toBe(aisha.id);
    const activity = await db.shiftActivity.findFirstOrThrow({ where: { shiftId: evening.id } });
    expect(activity.details).toContain(`Confirmed despite: ${receivers[0].check.warnings[0].message}.`);
  });
});
