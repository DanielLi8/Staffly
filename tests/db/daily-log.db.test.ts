import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { loadCallShiftOptions, recordPhoneCall, searchCallableStaff } from "@/app/actions/phone-calls";
import { loadDailyLog } from "@/lib/daily-log/load";
import { db } from "@/lib/db";
import { hospitalDate, hospitalMinutesOfDay } from "@/lib/timezone";
import { as, cleanup, createFixtures, createShift, type RaceFixtures } from "./race-helpers";

/** The daily log and the phone calls it shows, against real Postgres. */

let f: RaceFixtures;

const now = () => {
  const d = new Date();
  return { day: hospitalDate(d), minute: hospitalMinutesOfDay(d) };
};
const log = (over: { day?: string; personId?: string; departmentId?: string } = {}) =>
  loadDailyLog({ day: now().day, personId: "", departmentId: f.departmentId, ...over });

beforeAll(async () => {
  f = await createFixtures("daily-log", 2);
});
afterAll(() => cleanup(f));

describe("recordPhoneCall", () => {
  it("shows in the day's log and on the shift, without bidding or assigning", async () => {
    const shift = await createShift(f);
    const saved = await as(f.sarah, () =>
      recordPhoneCall({ staffId: f.workers[0].id, shiftId: shift.id, result: "SAID_YES", note: "After 3", ...now() })
    );
    expect(saved).toEqual({ ok: true });

    const { entries } = await log();
    const call = entries.find((e) => e.shift?.id === shift.id);
    expect(call).toMatchObject({
      kind: "call",
      title: `Called ${f.workers[0].name}`,
      details: "Said yes. After 3",
      actorName: f.sarah.name,
    });
    // One line, not a second one from the shift's own activity row.
    expect(entries.filter((e) => e.shift?.id === shift.id)).toHaveLength(1);

    const after = await db.shift.findUniqueOrThrow({
      where: { id: shift.id },
      include: { bids: true, activities: true },
    });
    expect(after).toMatchObject({ status: "OPEN", assignedWorkerId: null, bids: [] });
    expect(after.activities.map((a) => a.action)).toEqual(["PHONE_CALL_RECORDED"]);
  });

  it("lists a call made just now after what was done earlier in the same minute", async () => {
    const shift = await createShift(f);
    await db.shiftActivity.create({ data: { shiftId: shift.id, actorId: f.sarah.id, action: "SHIFT_CREATED" } });
    await as(f.sarah, () =>
      recordPhoneCall({ staffId: f.workers[0].id, shiftId: shift.id, result: "NO_ANSWER", note: "", ...now() })
    );
    const titles = (await log()).entries.filter((e) => e.shift?.id === shift.id).map((e) => e.title);
    expect(titles).toEqual(["Shift created", `Called ${f.workers[0].name}`]);
  });

  it("files a call that isn't about a shift under the person's unit", async () => {
    await as(f.james, () =>
      recordPhoneCall({ staffId: f.workers[1].id, shiftId: null, result: "NO_ANSWER", note: "", ...now() })
    );
    const byJames = await log({ personId: f.james.id });
    expect(byJames.entries.map((e) => [e.title, e.shift])).toEqual([[`Called ${f.workers[1].name}`, null]]);
    expect(byJames.summary).toBe("1 phone call");
  });

  it("refuses other roles, bad times and missing details", async () => {
    const call = { staffId: f.workers[0].id, shiftId: null, result: "NO_ANSWER" as const, note: "", ...now() };
    await expect(as(f.workers[0], () => recordPhoneCall(call))).rejects.toThrow("FORBIDDEN");
    await expect(as(f.workers[0], () => searchCallableStaff(""))).rejects.toThrow("FORBIDDEN");
    await expect(as(f.workers[0], () => loadCallShiftOptions(f.workers[0].id))).rejects.toThrow("FORBIDDEN");

    const tomorrow = hospitalDate(new Date(Date.now() + 86_400_000));
    const lastMonth = hospitalDate(new Date(Date.now() - 30 * 86_400_000));
    for (const bad of [{ day: tomorrow }, { day: lastMonth }, { result: "OTHER" as const }, { staffId: f.sarah.id }, { shiftId: "gone" }]) {
      expect(await as(f.sarah, () => recordPhoneCall({ ...call, ...bad }))).toMatchObject({ ok: false });
    }
  });
});

describe("loadDailyLog", () => {
  it("follows one scheduler through the day, with who the callout messaged", async () => {
    const shift = await createShift(f);
    const base = Date.now();
    const step = (action: string, actorId: string, offset: number, details: string | null = null) => ({
      shiftId: shift.id,
      actorId,
      action,
      details,
      createdAt: new Date(base + offset),
    });
    await db.shiftActivity.createMany({
      data: [
        step("CALLOUT_TIER1_SENT", f.sarah.id, 0),
        step("SHIFT_DECLINED", f.workers[0].id, 20, "Said no."),
        step("CALLOUT_STOPPED", f.james.id, 30),
      ],
    });
    await db.outreachAttempt.createMany({
      data: [
        { shiftId: shift.id, userId: f.workers[0].id, tier: 1, channel: "IN_APP", status: "DELIVERED", createdAt: new Date(base + 10) },
        // Never went out, so it isn't a contact.
        { shiftId: shift.id, userId: f.workers[1].id, tier: 1, channel: "SMS", status: "QUEUED", createdAt: new Date(base + 10) },
      ],
    });

    const everyone = (await log()).entries.filter((e) => e.shift?.id === shift.id);
    expect(everyone.map((e) => [e.title, e.actorName, e.contacted])).toEqual([
      ["Tier 1 outreach sent", null, [f.workers[0].name]],
      ["Shift declined", f.workers[0].name, []],
      ["Outreach stopped", f.james.name, []],
    ]);

    const sarah = (await log({ personId: f.sarah.id })).entries.filter((e) => e.shift?.id === shift.id);
    expect(sarah.map((e) => e.title)).toEqual(["Tier 1 outreach sent"]);
  });

  it("keeps other days and other units out", async () => {
    const yesterday = hospitalDate(new Date(Date.now() - 86_400_000));
    expect((await log({ day: yesterday })).entries).toEqual([]);
    expect((await log({ departmentId: "elsewhere" })).entries).toEqual([]);
  });
});
