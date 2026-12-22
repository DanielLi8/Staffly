import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { approveShiftSwapRequest, denyShiftSwapRequest, listDecidedShiftSwaps, listPendingShiftSwapApprovals } from "@/app/actions/shift-swap-approvals";
import {
  acceptShiftSwapRequest,
  createShiftSwapRequest,
  listUnitGiveawayCandidates,
  listUnitSwapCandidates,
  rejectShiftSwapRequest,
} from "@/app/actions/shift-swap";
import { SWAP_OVERTIME_WARNING } from "@/lib/shift-swap/eligibility";
import { personWarningKey } from "@/lib/schedule-rules";
import { payPeriodFor } from "@/lib/schedule-rules/pay-period";
import { as, cleanup, createFixtures, createShift, ROUNDS, wins, type RaceFixtures } from "./race-helpers";

/**
 * Shift Swap / Giveaway races against real Postgres (R8, R9, R14 in the plan,
 * plus the colleague's accept vs reject): every decision on a request, and
 * every reassignment of a shift, has exactly one winner.
 */

const HOUR = 60 * 60 * 1000;

let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("swaps", 4);
});

afterAll(async () => {
  await cleanup(f);
  await db.$disconnect();
});

const swapNotes = (userIds: string[], since: Date) =>
  db.notification.findMany({
    where: { userId: { in: userIds }, createdAt: { gte: since }, type: { in: ["SWAP_APPROVED", "SWAP_DENIED"] } },
    select: { type: true },
  });

/** A giveaway of one of `from`'s shifts to `to`, already accepted by `to`. */
async function pendingGiveaway(from: { id: string }, to: { id: string }) {
  const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: from.id });
  const request = await db.shiftSwapRequest.create({
    data: {
      requesterId: from.id,
      giveShiftId: shift.id,
      kind: "GIVEAWAY",
      targetUserId: to.id,
      status: "PENDING_APPROVAL",
      respondedAt: new Date(),
    },
  });
  return { shift, request };
}

describe("R8: one admin approves a giveaway while another denies it", () => {
  it("exactly one decision lands, and the parties hear only that one", async () => {
    const [a, b] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const { shift, request } = await pendingGiveaway(a, b);
      const since = new Date();

      const [approve, deny] = await Promise.all([
        as(f.sarah, () => approveShiftSwapRequest(request.id)),
        as(f.james, () => denyShiftSwapRequest(request.id, "Unit is short that day")),
      ]);

      expect(wins([approve, deny])).toBe(1);
      const after = await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: request.id } });
      const owner = (await db.shift.findUniqueOrThrow({ where: { id: shift.id } })).assignedWorkerId;
      const notes = (await swapNotes([a.id, b.id], since)).map((n) => n.type);
      if (approve.ok) {
        expect(after).toMatchObject({ status: "APPROVED", approvedById: f.sarah.id });
        expect(owner).toBe(b.id);
        expect(notes).toEqual(["SWAP_APPROVED", "SWAP_APPROVED"]);
        expect(deny).toEqual({ ok: false, error: `This request was just approved by ${f.sarah.name}.` });
      } else {
        expect(after).toMatchObject({ status: "DENIED", approvedById: f.james.id });
        expect(owner).toBe(a.id);
        expect(notes).toEqual(["SWAP_DENIED", "SWAP_DENIED"]);
        expect(approve).toEqual({ ok: false, error: `This request was just denied by ${f.james.name}.` });
      }
    }
  });
});

describe("denying needs a reason", () => {
  it("refuses a blank or overlong reason and leaves the request waiting", async () => {
    const [a, b] = f.workers;
    const { request } = await pendingGiveaway(a, b);
    for (const reason of ["", "   ", "x".repeat(301), undefined as unknown as string]) {
      expect((await as(f.sarah, () => denyShiftSwapRequest(request.id, reason))).ok).toBe(false);
    }
    expect((await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING_APPROVAL");
  });

  it("saves the reason, tells both people, and lists it as decided", async () => {
    const [a, b] = f.workers;
    const { shift, request } = await pendingGiveaway(a, b);
    const since = new Date();

    expect(await as(f.sarah, () => denyShiftSwapRequest(request.id, "  Too few RNs that day  "))).toEqual({ ok: true });

    const notes = await db.notification.findMany({
      where: { type: "SWAP_DENIED", createdAt: { gte: since }, userId: { in: [a.id, b.id] } },
    });
    expect(notes.map((n) => n.userId).sort()).toEqual([a.id, b.id].sort());
    for (const note of notes) expect(note.message).toMatch(/Reason: Too few RNs that day$/);
    expect((await db.shift.findUniqueOrThrow({ where: { id: shift.id } })).assignedWorkerId).toBe(a.id);
    const decided = await as(f.sarah, () => listDecidedShiftSwaps());
    expect(decided.find((r) => r.id === request.id)).toMatchObject({
      approved: false,
      decidedByName: f.sarah.name,
      denialReason: "Too few RNs that day",
    });
    await expect(as(a, () => listDecidedShiftSwaps())).rejects.toThrow("FORBIDDEN");
  });
});

describe("a giveaway that puts the colleague over 75 hours", () => {
  it("goes out, reaches the manager with a warning, and is approved only once that is confirmed", async () => {
    const [a, , c] = f.workers;
    // Every other day from the start of a pay period no default fixture shift
    // falls in: 6 x 12 h, then 12 h more, and never 7 days in a row.
    const start = payPeriodFor(new Date(Date.now() + 700 * 24 * HOUR)).start.getTime();
    const at = (day: number) => (start + day * 24 * HOUR + 12 * HOUR - Date.now()) / HOUR;
    for (const day of [0, 2, 4, 6, 8, 10]) {
      await createShift(f, { status: "ASSIGNED", assignedWorkerId: c.id, hoursAhead: at(day) });
    }
    const give = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id, hoursAhead: at(12) });

    const candidate = (await as(a, () => listUnitGiveawayCandidates(give.id))).find((x) => x.userId === c.id);
    expect(candidate).toMatchObject({ eligible: true, warning: SWAP_OVERTIME_WARNING });

    const created = await as(a, () => createShiftSwapRequest({ giveShiftId: give.id, kind: "GIVEAWAY", targetUserId: c.id }));
    if (!created.ok) throw new Error(created.error);
    expect(await as(c, () => acceptShiftSwapRequest(created.id))).toEqual({ ok: true });

    const pending = (await as(f.sarah, () => listPendingShiftSwapApprovals())).find((r) => r.id === created.id)!;
    const warnings = pending.receivers.flatMap((r) => r.check.warnings.map((w) => personWarningKey(r.userId, w)));
    expect(warnings.length).toBeGreaterThan(0);

    expect((await as(f.sarah, () => approveShiftSwapRequest(created.id))).ok).toBe(false);
    expect(await as(f.sarah, () => approveShiftSwapRequest(created.id, warnings))).toEqual({ ok: true });
    expect((await db.shift.findUniqueOrThrow({ where: { id: give.id } })).assignedWorkerId).toBe(c.id);
  });
});

describe("swaps stay within one discipline", () => {
  it("hides, refuses, and won't approve a colleague in another role", async () => {
    const [a, b, , d] = f.workers;
    const original = d.position;
    await db.user.update({ where: { id: d.id }, data: { position: "Personal Support Worker" } });
    try {
      const give = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id });
      const theirs = await createShift(f, { status: "ASSIGNED", assignedWorkerId: d.id });

      const giveaway = (await as(a, () => listUnitGiveawayCandidates(give.id))).map((x) => x.userId);
      expect(giveaway).toContain(b.id);
      expect(giveaway).not.toContain(d.id);
      expect((await as(a, () => listUnitSwapCandidates(give.id))).map((x) => x.userId)).not.toContain(d.id);

      const input = { giveShiftId: give.id, targetUserId: d.id };
      for (const attempt of [
        { ...input, kind: "GIVEAWAY" as const },
        { ...input, kind: "SWAP" as const, receiveShiftId: theirs.id },
      ]) {
        const result = await as(a, () => createShiftSwapRequest(attempt));
        expect(result.ok ? "" : result.error).toMatch(/within one role/);
      }

      // Sent before the rule existed: can't be accepted, nor approved if already accepted.
      const old = await db.shiftSwapRequest.create({
        data: { requesterId: a.id, giveShiftId: give.id, kind: "GIVEAWAY", targetUserId: d.id },
      });
      expect((await as(d, () => acceptShiftSwapRequest(old.id))).ok).toBe(false);
      await db.shiftSwapRequest.update({ where: { id: old.id }, data: { status: "PENDING_APPROVAL" } });
      const listed = (await as(f.sarah, () => listPendingShiftSwapApprovals())).find((r) => r.id === old.id);
      expect(listed?.disciplineMismatch).toMatch(/within one role/);
      expect((await as(f.sarah, () => approveShiftSwapRequest(old.id))).ok).toBe(false);
      expect((await db.shift.findUniqueOrThrow({ where: { id: give.id } })).assignedWorkerId).toBe(a.id);
      expect(await as(f.sarah, () => denyShiftSwapRequest(old.id, "Different roles"))).toEqual({ ok: true });
    } finally {
      await db.user.update({ where: { id: d.id }, data: { position: original } });
    }
  });
});

describe("R9: two approvals move the same shift", () => {
  it("two admins approving one request (a double click) reassign it once", async () => {
    const [a, b] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const { shift, request } = await pendingGiveaway(a, b);

      const results = await Promise.all([
        as(f.sarah, () => approveShiftSwapRequest(request.id)),
        as(f.james, () => approveShiftSwapRequest(request.id)),
      ]);

      expect(wins(results)).toBe(1);
      expect(await db.shiftActivity.count({ where: { shiftId: shift.id, action: "SHIFT_GIVEAWAY_REASSIGNED" } })).toBe(1);
    }
  });

  it("a giveaway and a swap that both take the same shift: one is approved, the other refused", async () => {
    const [a, b, c] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      // A gives shift S to B; separately C offers C's shift T in exchange for S.
      const { shift: s, request: giveaway } = await pendingGiveaway(a, b);
      const t = await createShift(f, { status: "ASSIGNED", assignedWorkerId: c.id });
      const swap = await db.shiftSwapRequest.create({
        data: {
          requesterId: c.id,
          giveShiftId: t.id,
          kind: "SWAP",
          targetUserId: a.id,
          receiveShiftId: s.id,
          status: "PENDING_APPROVAL",
          respondedAt: new Date(),
        },
      });

      const results = await Promise.all([
        as(f.sarah, () => approveShiftSwapRequest(giveaway.id)),
        as(f.james, () => approveShiftSwapRequest(swap.id)),
      ]);

      expect(wins(results)).toBe(1);
      const [sAfter, tAfter] = await Promise.all([
        db.shift.findUniqueOrThrow({ where: { id: s.id } }),
        db.shift.findUniqueOrThrow({ where: { id: t.id } }),
      ]);
      if (results[0].ok) {
        expect([sAfter.assignedWorkerId, tAfter.assignedWorkerId]).toEqual([b.id, c.id]);
        expect(results[1]).toEqual({ ok: false, error: "The receive shift is no longer valid for this request." });
        expect((await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: swap.id } })).status).toBe("PENDING_APPROVAL");
      } else {
        expect([sAfter.assignedWorkerId, tAfter.assignedWorkerId]).toEqual([c.id, a.id]);
        expect(results[0]).toEqual({ ok: false, error: "The give shift is no longer valid for this request." });
        expect((await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: giveaway.id } })).status).toBe(
          "PENDING_APPROVAL"
        );
      }
    }
  });
});

describe("R14: a worker submits the same giveaway twice at once (double tap)", () => {
  it("creates one active request", async () => {
    // A colleague who isn't picking up shifts elsewhere in this file, so the
    // 7-day pickup rule never refuses the request on its own.
    const [a, , , d] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id });
      const input = { giveShiftId: shift.id, kind: "GIVEAWAY" as const, targetUserId: d.id };

      const results = await Promise.all([
        as(a, () => createShiftSwapRequest(input)),
        as(a, () => createShiftSwapRequest(input)),
      ]);

      expect(wins(results)).toBe(1);
      expect(results.find((r) => !r.ok)).toEqual({
        ok: false,
        error: "This shift already has a pending swap request.",
      });
      expect(await db.shiftSwapRequest.count({ where: { giveShiftId: shift.id } })).toBe(1);
    }
  });
});

describe("the colleague accepts and rejects at once (two tabs)", () => {
  it("records exactly one answer", async () => {
    const [a, b] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id });
      const request = await db.shiftSwapRequest.create({
        data: { requesterId: a.id, giveShiftId: shift.id, kind: "GIVEAWAY", targetUserId: b.id },
      });

      const results = await Promise.all([
        as(b, () => acceptShiftSwapRequest(request.id)),
        as(b, () => rejectShiftSwapRequest(request.id)),
      ]);

      expect(wins(results)).toBe(1);
      const after = await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: request.id } });
      expect(after.status).toBe(results[0].ok ? "PENDING_APPROVAL" : "REJECTED");
    }
  });
});
