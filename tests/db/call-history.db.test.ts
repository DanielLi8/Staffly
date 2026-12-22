import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { declineShift, placeBid, withdrawBid } from "@/app/actions/bids";
import { assignWorker, cancelShift } from "@/app/actions/shifts";
import { leaveSickCallUncovered, openSickCallCover, recordSickCall } from "@/app/actions/sick-call";
import { startCalloutCampaign } from "@/lib/callout/campaign";
import { parseHistoryFilters } from "@/lib/call-history/filters";
import { HISTORY_PAGE_SIZE, loadHistoryDetail, loadHistoryPage } from "@/lib/call-history/load";
import { as, cleanup, createFixtures, createShift, type RaceFixtures } from "./race-helpers";

/** The history against real Postgres, driven through the same actions the app uses. */

let f: RaceFixtures;

beforeAll(async () => {
  vi.stubEnv("INNGEST_EVENT_KEY", "");
  vi.stubEnv("INNGEST_SIGNING_KEY", "");
  f = await createFixtures("history", 5);
});

afterAll(async () => {
  await cleanup(f);
  await db.$disconnect();
  vi.unstubAllEnvs();
});

const filters = (over: Record<string, string> = {}) => parseHistoryFilters({ department: f.departmentId, ...over });

async function sickCallFor(worker: { id: string }, note?: string) {
  const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: worker.id });
  expect(await as(f.sarah, () => recordSickCall({ shiftId: shift.id, expectedVersion: shift.version, note }))).toEqual({ ok: true });
  return { shift, sickCall: await db.sickCall.findUniqueOrThrow({ where: { shiftId: shift.id } }) };
}

describe("call history", () => {
  it("keeps the whole story of a covered sick call, including answers that were taken back", async () => {
    const [sick, winner, decliner, withdrawer, quiet] = f.workers;
    const { shift, sickCall } = await sickCallFor(sick, "Flu");
    const cover = await as(f.james, () => openSickCallCover({ sickCallId: sickCall.id }));
    if (!cover.ok) throw new Error(cover.error);
    const id = cover.coverShiftId;

    expect(await as(winner, () => placeBid({ shiftId: id, durationScope: "FULL" }))).toEqual({ ok: true });
    expect(await as(withdrawer, () => placeBid({ shiftId: id, durationScope: "FULL" }))).toEqual({ ok: true });
    expect(await as(withdrawer, () => withdrawBid(id))).toEqual({ ok: true });
    // Nothing left to withdraw: refused, and nothing extra is logged.
    expect((await as(withdrawer, () => withdrawBid(id))).ok).toBe(false);
    expect(await as(decliner, () => declineShift(id))).toEqual({ ok: true });
    expect(await as(f.sarah, () => assignWorker(id, winner.id))).toEqual({ ok: true });

    const detail = await loadHistoryDetail(sickCall.id);
    expect(detail).toMatchObject({
      type: "sick",
      shiftId: shift.id,
      sickCall: { workerName: sick.name, recordedByName: f.sarah.name, note: "Flu" },
      callout: { shiftId: id },
      outcome: { label: `Covered by ${winner.name}` },
      nextSickCall: null,
    });
    expect(Object.fromEntries(detail!.contacts.map((c) => [c.person.id, c.answer.kind]))).toEqual({
      [winner.id]: "AWARDED",
      [withdrawer.id]: "WITHDREW",
      [decliner.id]: "DECLINED",
      [quiet.id]: "NONE",
    });
    expect(detail!.contacts.every((c) => c.contactedAt !== null)).toBe(true);

    const actions = detail!.events.map((e) => e.action);
    expect(actions.slice(0, 2)).toEqual(["SICK_CALL_RECORDED", "SICK_CALL_COVER_POSTED"]);
    expect(actions.filter((a) => a === "BID_WITHDRAWN")).toHaveLength(1);
    expect(actions).toEqual(expect.arrayContaining(["CALLOUT_STARTED", "BID_PLACED", "SHIFT_DECLINED", "WORKER_ASSIGNED"]));
    expect(detail!.events.find((e) => e.action === "CALLOUT_TIER1_SENT")?.actorName).toBeNull();
    expect(detail!.events.find((e) => e.action === "SICK_CALL_COVER_POSTED")?.actorName).toBe(f.james.name);

    // The cover belongs to the sick call; it is not an entry of its own.
    expect(await loadHistoryDetail(id)).toBeNull();
    const { entries } = await loadHistoryPage(filters());
    expect(entries.map((e) => e.id)).toContain(sickCall.id);
    expect(entries.map((e) => e.id)).not.toContain(id);
    expect(entries.find((e) => e.id === sickCall.id)).toMatchObject({ contactedCount: 4, sickName: sick.name });

    // The person who covered can be searched for too, and a chained sick call links on.
    const covered = await loadHistoryPage(filters({ name: winner.name, type: "sick" }));
    expect(covered.entries.map((e) => e.id)).toEqual([sickCall.id]);
    const taken = await db.shift.findUniqueOrThrow({ where: { id } });
    expect(await as(f.sarah, () => recordSickCall({ shiftId: id, expectedVersion: taken.version }))).toEqual({ ok: true });
    const chained = await db.sickCall.findUniqueOrThrow({ where: { shiftId: id } });
    expect(await loadHistoryDetail(sickCall.id)).toMatchObject({
      outcome: { label: `${winner.name} took it, then called in sick` },
      nextSickCall: { id: chained.id, workerName: winner.name },
    });
    expect(await loadHistoryDetail(chained.id)).toMatchObject({ type: "sick", callout: null, contacts: [] });
  });

  it("keeps closed calls: left uncovered, cancelled and ended unfilled", async () => {
    const { sickCall } = await sickCallFor(f.workers[0]);
    expect(await as(f.sarah, () => leaveSickCallUncovered({ sickCallId: sickCall.id }))).toEqual({ ok: true });

    const cancelled = await createShift(f);
    await startCalloutCampaign(cancelled.id);
    const { version } = await db.shift.findUniqueOrThrow({ where: { id: cancelled.id } });
    expect((await as(f.sarah, () => cancelShift(cancelled.id, version))).ok).toBe(true);

    const ended = await createShift(f, { hoursAhead: -48 });
    await startCalloutCampaign(ended.id);
    const rostered = await createShift(f, { status: "ASSIGNED", assignedWorkerId: f.workers[0].id });

    const { entries } = await loadHistoryPage(filters());
    const label = (id: string) => entries.find((e) => e.id === id)?.outcome.label;
    expect(label(sickCall.id)).toBe("Left uncovered");
    expect(label(cancelled.id)).toBe("Cancelled");
    expect(label(ended.id)).toBe("Not filled");
    // Never out on callout, so not history.
    expect(label(rostered.id)).toBeUndefined();
    expect(await loadHistoryDetail(rostered.id)).toBeNull();

    expect((await loadHistoryPage(filters({ type: "callout" }))).entries.every((e) => e.type === "callout")).toBe(true);
    expect((await loadHistoryPage(filters({ type: "sick" }))).entries.every((e) => e.type === "sick")).toBe(true);
  });

  it("pages through both kinds in one order without gaps or repeats", async () => {
    const start = Date.now() + 400 * 24 * 3_600_000;
    for (let i = 0; i < HISTORY_PAGE_SIZE + 3; i++) {
      const shift = await createShift(f, { hoursAhead: (start - Date.now()) / 3_600_000 + Math.floor(i / 2) });
      if (i % 2 === 0) await db.calloutCampaign.create({ data: { shiftId: shift.id } });
      else await db.sickCall.create({ data: { shiftId: shift.id, workerId: f.workers[0].id, recordedById: f.sarah.id } });
    }
    const first = await loadHistoryPage(filters());
    const all = [...first.entries];
    for (let page = 2; page <= first.pageCount; page++) {
      all.push(...(await loadHistoryPage(filters({ page: String(page) }))).entries);
    }
    expect(first.entries).toHaveLength(HISTORY_PAGE_SIZE);
    expect(all).toHaveLength(first.total);
    expect(new Set(all.map((e) => e.id)).size).toBe(first.total);
    const times = all.map((e) => e.startsAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    // Past the end lands on the last page rather than an empty one.
    expect((await loadHistoryPage(filters({ page: "99" }))).page).toBe(first.pageCount);
  });
});
