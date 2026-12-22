import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { cancelShift } from "@/app/actions/shifts";
import { leaveSickCallUncovered, openSickCallCover, recordSickCall } from "@/app/actions/sick-call";
import { loadFillDashboard } from "@/lib/callout/dashboard";
import { workerAvailableShiftWhere } from "@/lib/authz";
import { placeBid } from "@/app/actions/bids";
import { as, cleanup, createFixtures, createShift, ROUNDS, wins, type RaceFixtures } from "./race-helpers";

/**
 * Sick calls against real Postgres: the record step and the cover decision are
 * each contested writes, so two admins (or an admin and a cancel) acting at
 * once must leave exactly one outcome, and the loser is told what happened.
 */

let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("sickcall");
});

afterAll(async () => {
  await cleanup(f);
  await db.$disconnect();
});

async function assignedShift(hoursAhead = 30) {
  return createShift(f, { status: "ASSIGNED", assignedWorkerId: f.workers[0].id, hoursAhead });
}

async function recordedSickCall() {
  const shift = await assignedShift();
  const res = await as(f.sarah, () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version }));
  expect(res).toEqual({ ok: true });
  return db.sickCall.findUniqueOrThrow({ where: { shiftId: shift.id } });
}

describe("recording a sick call", () => {
  it("takes the worker off, keeps who it was, cancels pending swaps and notifies them", async () => {
    const [sick, colleague] = f.workers;
    const shift = await assignedShift();
    const swap = await db.shiftSwapRequest.create({
      data: { requesterId: sick.id, targetUserId: colleague.id, giveShiftId: shift.id, kind: "GIVEAWAY" },
    });

    const res = await as(f.sarah, () =>
      recordSickCall({ shiftId: shift.id, expectedVersion: shift.version, note: "  Flu, back Thursday  " })
    );

    expect(res).toEqual({ ok: true });
    const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id }, include: { sickCall: true } });
    expect(after).toMatchObject({ status: "SICK_CALL", assignedWorkerId: null, version: shift.version + 1 });
    expect(after.sickCall).toMatchObject({
      workerId: sick.id,
      recordedById: f.sarah.id,
      note: "Flu, back Thursday",
      status: "PENDING",
      coverShiftId: null,
    });
    expect((await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: swap.id } })).status).toBe("CANCELLED");
    expect(await db.notification.count({ where: { userId: sick.id, shiftId: shift.id, type: "SHIFT_SICK_CALL" } })).toBe(1);
    expect(await db.shiftActivity.findFirst({ where: { shiftId: shift.id, action: "SICK_CALL_RECORDED" } })).toMatchObject({
      details: `${sick.name} called in sick. Note: Flu, back Thursday`,
    });
  });

  it("refuses an open shift and a shift that has ended", async () => {
    const open = await createShift(f);
    expect(await as(f.sarah, () => recordSickCall({ shiftId: open.id, expectedVersion: open.version }))).toEqual({
      ok: false,
      error: "Only an assigned shift can be marked as a sick call.",
    });
    const ended = await assignedShift(-13);
    expect(await as(f.sarah, () => recordSickCall({ shiftId: ended.id, expectedVersion: ended.version }))).toEqual({
      ok: false,
      error: "This shift has already ended.",
    });
  });

  it("is ADMIN-only", async () => {
    const shift = await assignedShift();
    await expect(
      as(f.workers[0], () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version }))
    ).rejects.toThrow("FORBIDDEN");
  });
});

describe("S1: two admins record the same sick call", () => {
  it("records it once; the other admin is told who did", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const shift = await assignedShift();
      const results = await Promise.all([
        as(f.sarah, () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version })),
        as(f.james, () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version })),
      ]);

      expect(wins(results)).toBe(1);
      const winner = results[0].ok ? f.sarah : f.james;
      const loser = results[results[0].ok ? 1 : 0];
      expect(loser).toEqual({
        ok: false,
        error: `This shift was just marked as a sick call by ${winner.name}. Review the latest details and try again.`,
      });
      expect(await db.sickCall.count({ where: { shiftId: shift.id } })).toBe(1);
      expect(await db.notification.count({ where: { shiftId: shift.id, type: "SHIFT_SICK_CALL" } })).toBe(1);
    }
  });
});

describe("S2: an admin records a sick call while another cancels the shift", () => {
  it("exactly one lands", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const shift = await assignedShift();
      const [sick, cancel] = await Promise.all([
        as(f.sarah, () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version })),
        as(f.james, () => cancelShift(shift.id, shift.version)),
      ]);

      expect(wins([sick, cancel])).toBe(1);
      const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id } });
      if (sick.ok) {
        expect(after.status).toBe("SICK_CALL");
      } else {
        expect(after.status).toBe("CANCELLED");
        expect(await db.sickCall.count({ where: { shiftId: shift.id } })).toBe(0);
      }
    }
  });
});

describe("posting a cover callout", () => {
  it("posts a new open shift with the original's details and starts its callout", async () => {
    const sickCall = await recordedSickCall();
    const original = await db.shift.findUniqueOrThrow({ where: { id: sickCall.shiftId } });

    const res = await as(f.james, () => openSickCallCover({ sickCallId: sickCall.id }));

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const cover = await db.shift.findUniqueOrThrow({ where: { id: res.coverShiftId }, include: { campaign: true } });
    expect(cover).toMatchObject({
      status: "OPEN",
      assignedWorkerId: null,
      departmentId: original.departmentId,
      roleNeeded: original.roleNeeded,
      unit: original.unit,
      location: original.location,
      startsAt: original.startsAt,
      endsAt: original.endsAt,
      createdById: f.james.id,
    });
    expect(cover.smsCode).toBeTruthy();
    expect(cover.campaign).not.toBeNull();
    expect(await db.sickCall.findUniqueOrThrow({ where: { id: sickCall.id } })).toMatchObject({
      status: "COVER_POSTED",
      coverShiftId: cover.id,
      decidedById: f.james.id,
    });
    // The fixture workers are in the shift's unit with no availability entered (tier 2): the
    // dashboard counts the two colleagues there, never the worker who is sick.
    const dashboard = await loadFillDashboard(cover.id);
    expect(dashboard?.tiers.find((t) => t.tier === 2)?.candidateCount).toBe(f.workers.length - 1);
    // The original stays a sick call; the cover is a separate shift.
    expect((await db.shift.findUniqueOrThrow({ where: { id: original.id } })).status).toBe("SICK_CALL");
  });
});

describe("the sick worker and the cover shift", () => {
  it("is hidden from the sick worker's open shifts and refuses their bid; colleagues see and bid", async () => {
    const sickCall = await recordedSickCall();
    const res = await as(f.james, () => openSickCallCover({ sickCallId: sickCall.id }));
    if (!res.ok) throw new Error(res.error);
    const [sick, colleague] = f.workers;
    const visibleTo = async (w: { id: string }) =>
      (await db.shift.findMany({ where: workerAvailableShiftWhere({ id: w.id, role: "STAFF" }), select: { id: true } })).map(
        (s) => s.id
      );

    expect(await visibleTo(sick)).not.toContain(res.coverShiftId);
    expect(await visibleTo(colleague)).toContain(res.coverShiftId);
    expect(await as(sick, () => placeBid({ shiftId: res.coverShiftId, durationScope: "FULL" }))).toEqual({
      ok: false,
      error: "This shift covers your sick call, so you can't bid on it.",
    });
    expect(await as(colleague, () => placeBid({ shiftId: res.coverShiftId, durationScope: "FULL" }))).toEqual({ ok: true });
  });
});

describe("S3: two admins post a cover callout for one sick call", () => {
  it("posts exactly one cover shift; the other admin is told who did", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const sickCall = await recordedSickCall();
      const results = await Promise.all([
        as(f.sarah, () => openSickCallCover({ sickCallId: sickCall.id })),
        as(f.james, () => openSickCallCover({ sickCallId: sickCall.id })),
      ]);

      expect(wins(results)).toBe(1);
      const winner = results[0].ok ? f.sarah : f.james;
      expect(results[results[0].ok ? 1 : 0]).toEqual({
        ok: false,
        error: `A cover callout was just posted by ${winner.name}.`,
      });
      expect(
        await db.shift.count({ where: { departmentId: f.departmentId, coversSickCall: { id: sickCall.id } } })
      ).toBe(1);
    }
  });
});

describe("S4: one admin posts cover while another leaves it uncovered", () => {
  it("exactly one decision stands, and a cover exists only if posting won", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const sickCall = await recordedSickCall();
      const [cover, leave] = await Promise.all([
        as(f.sarah, () => openSickCallCover({ sickCallId: sickCall.id })),
        as(f.james, () => leaveSickCallUncovered({ sickCallId: sickCall.id })),
      ]);

      expect(wins([cover, leave])).toBe(1);
      const after = await db.sickCall.findUniqueOrThrow({ where: { id: sickCall.id } });
      if (cover.ok) {
        expect(after).toMatchObject({ status: "COVER_POSTED", decidedById: f.sarah.id });
        expect(after.coverShiftId).not.toBeNull();
        expect(leave).toEqual({ ok: false, error: `A cover callout was just posted by ${f.sarah.name}.` });
      } else {
        expect(after).toMatchObject({ status: "LEFT_UNCOVERED", decidedById: f.james.id, coverShiftId: null });
        expect(cover).toEqual({ ok: false, error: `This sick call was just left uncovered by ${f.james.name}.` });
      }
    }
  });
});
