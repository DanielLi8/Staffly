import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role, User } from "@prisma/client";
import { db } from "@/lib/db";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { as, cleanup, createFixtures, createShift, type RaceFixtures } from "./race-helpers";
import { assignWorker, cancelShift, createShift as postShift, editShiftTime } from "@/app/actions/shifts";
import { addToCallout, stopCallout } from "@/app/actions/callout";
import { placeUnitShift, removeUnitShift, setUnitNeed } from "@/app/actions/unit-schedule";
import {
  approveShiftSwapRequest,
  denyShiftSwapRequest,
  listDecidedShiftSwaps,
  listPendingShiftSwapApprovals,
} from "@/app/actions/shift-swap-approvals";
import {
  acceptShiftSwapRequest,
  createShiftSwapRequest,
  listUnitGiveawayCandidates,
} from "@/app/actions/shift-swap";
import { createStaffMember } from "@/app/actions/staff";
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
import { loadDraftPreview, loadPlanner } from "@/lib/schedule-planner/load";
import { addMonths } from "@/lib/unit-schedule/month";
import { recordSickCall } from "@/app/actions/sick-call";
import { listHandPickCandidates } from "@/lib/callout/hand-pick";
import { shiftListWhere } from "@/lib/authz";
import { loadUnitSchedule } from "@/lib/unit-schedule/load";
import { hospitalDate } from "@/lib/timezone";

/** What each role may do to a real shift, through the real actions: a manager only in their own unit. */

let mine: RaceFixtures;
let other: RaceFixtures;
let manager: User;
let clerk: User;
let secondClerk: User;

beforeAll(async () => {
  mine = await createFixtures("roles-mine");
  other = await createFixtures("roles-other");
  const member = (role: Role, name: string) =>
    db.user.create({
      data: {
        name,
        email: `roles-${name.split(" ")[0].toLowerCase()}-${mine.tag}@test.invalid`,
        role,
        position: role === "UNIT_CLERK" ? "Unit Clerk" : null,
        departmentMemberships: { create: { departmentId: mine.departmentId, title: name } },
      },
    });
  manager = await member("MANAGER", "Mona Manager");
  clerk = await member("UNIT_CLERK", "Cleo Clerk");
  secondClerk = await member("UNIT_CLERK", "Cass Clerk");
});

afterAll(async () => {
  // The manager and clerk are only referenced by rows the fixtures' shifts cascade to.
  for (const f of [mine, other]) {
    if (!f) continue;
    await db.notification.deleteMany({ where: { userId: { in: [manager.id, clerk.id, secondClerk.id] } } });
    await db.shiftSwapRequest.deleteMany({ where: { approvedById: manager.id } });
    await db.shiftActivity.deleteMany({ where: { actorId: manager.id } });
  }
  await cleanup(mine);
  await cleanup(other);
  await db.user.deleteMany({ where: { id: { in: [manager.id, clerk.id, secondClerk.id] } } });
});

const hoursLater = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

async function pendingGiveaway(f: RaceFixtures) {
  const [from, to] = f.workers;
  const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: from.id });
  const request = await db.shiftSwapRequest.create({
    data: { requesterId: from.id, giveShiftId: shift.id, kind: "GIVEAWAY", targetUserId: to.id, status: "PENDING_APPROVAL" },
  });
  return { shift, request, to };
}

describe("schedule planner", () => {
  const firstMonth = addMonths(hospitalDate(new Date()).slice(0, 7), 2);
  const start = (f: RaceFixtures) => startSchedulePlan({ departmentId: f.departmentId, firstMonth, months: 1 });
  const openPlan = (f: RaceFixtures) => db.schedulePlan.findFirstOrThrow({ where: { departmentId: f.departmentId, status: "DRAFT" } });

  it("a manager builds a draft in their unit only, and a clerk can't build at all", async () => {
    expect(await as(manager, () => start(mine))).toMatchObject({ ok: true });
    await expect(as(manager, () => start(other))).rejects.toThrow("FORBIDDEN");
    expect(await as(other.sarah, () => start(other))).toMatchObject({ ok: true });

    const [myPlan, theirPlan] = [await openPlan(mine), await openPlan(other)];
    const [worker] = mine.workers;
    const view = (await loadPlanner(mine.departmentId, undefined))!;
    const templateId = view.unit.templates[0].id;
    const cell = { userId: worker.id, date: `${firstMonth}-10`, templateId, replacesId: null, reason: null };
    const placed = await as(manager, () => placeDraftShift({ departmentId: mine.departmentId, planId: myPlan.id, ...cell }));
    expect(placed).toMatchObject({ ok: true });
    if (!placed.ok) return;

    // Naming their own unit with another unit's draft doesn't get a manager in.
    expect(
      await as(manager, () => discardSchedulePlan({ departmentId: mine.departmentId, planId: theirPlan.id }))
    ).toMatchObject({ ok: false });

    const plan = { departmentId: mine.departmentId, planId: myPlan.id };
    const rotation = { departmentId: mine.departmentId, userId: worker.id, weeks: 1, startsOn: "2026-08-23", days: [], expectedVersion: null };
    const theirs = { departmentId: other.departmentId, planId: theirPlan.id };
    for (const attempt of [
      () => as(clerk, () => start(mine)),
      () => as(clerk, () => saveStaffRotation(rotation)),
      () => as(clerk, () => getStaffRotation({ departmentId: mine.departmentId, userId: worker.id })),
      () => as(clerk, () => fillFromStaffRotation({ departmentId: mine.departmentId, userId: worker.id, from: cell.date, to: cell.date })),
      () => as(manager, () => fillFromStaffRotation({ departmentId: other.departmentId, userId: worker.id, from: cell.date, to: cell.date })),
      () => as(clerk, () => placeDraftShift({ ...plan, ...cell })),
      () => as(clerk, () => removeDraftShift({ ...plan, id: placed.shift.id })),
      () => as(clerk, () => discardSchedulePlan(plan)),
      () => as(clerk, () => publishSchedulePlan(plan)),
      () => as(manager, () => discardSchedulePlan(theirs)),
      () => as(manager, () => publishSchedulePlan(theirs)),
    ])
      await expect(attempt()).rejects.toThrow("FORBIDDEN");
    expect(await db.plannedShift.count({ where: { planId: myPlan.id } })).toBe(1);

    const startsAt = new Date(`${firstMonth}-11T12:00:00Z`);
    await db.availability.create({ data: { userId: worker.id, startsAt, endsAt: hoursLater(startsAt, 8), status: "UNAVAILABLE" } });
    expect((await loadPlanner(mine.departmentId, { month: firstMonth }))!.unit.availability).toHaveLength(1);
    const preview = (await loadDraftPreview(mine.departmentId, { month: firstMonth }))!;
    expect(preview.draft).toHaveLength(1);
    expect(preview.unit.availability).toEqual([]);
    expect(preview).not.toHaveProperty("rotations");

    expect(await as(manager, () => discardSchedulePlan(plan))).toMatchObject({ ok: true });
    expect(await loadDraftPreview(mine.departmentId, undefined)).toBeNull();
    await db.availability.deleteMany({ where: { userId: worker.id } });
    await db.schedulePlan.deleteMany({ where: { departmentId: other.departmentId } });
    await db.auditLog.deleteMany({ where: { targetId: { in: [mine.departmentId, other.departmentId] } } });
  });
});

describe("manager", () => {
  it("edits and cancels a shift in their unit, and is refused in another", async () => {
    const own = await createShift(mine);
    const theirs = await createShift(other);
    const edit = (s: typeof own) =>
      as(manager, () =>
        editShiftTime({ shiftId: s.id, startsAt: s.startsAt, endsAt: hoursLater(s.endsAt, -4), expectedVersion: 0 })
      );
    expect(await edit(own)).toEqual({ ok: true, uncovered: [] });
    await expect(edit(theirs)).rejects.toThrow("FORBIDDEN");

    expect(await as(manager, () => cancelShift(own.id, 1))).toEqual({ ok: true });
    await expect(as(manager, () => cancelShift(theirs.id, 0))).rejects.toThrow("FORBIDDEN");
    expect(await db.shift.findUnique({ where: { id: theirs.id } })).toMatchObject({ status: "OPEN", version: 0 });
  });

  it("can't post a shift for another unit", async () => {
    const startsAt = new Date(Date.now() + 48 * 3_600_000);
    const result = await as(manager, () =>
      postShift({
        unit: "R1",
        departmentId: other.departmentId,
        roleNeeded: "Registered Nurse",
        location: "x",
        startsAt,
        endsAt: hoursLater(startsAt, 8),
      })
    );
    expect(result).toMatchObject({ ok: false, fieldErrors: { departmentId: "Department not found" } });
  });

  it("places and removes shifts on their unit's grid only, and can't change needed numbers", async () => {
    const date = hospitalDate(new Date(Date.now() + 10 * 24 * 3_600_000));
    const view = (await loadUnitSchedule(mine.departmentId, date.slice(0, 7)))!;
    // The manager's own membership is access, not a roster row. Clerks work shifts, so they get one.
    expect(view.members.map((m) => m.userId).sort()).toEqual([...mine.workers, clerk, secondClerk].map((w) => w.id).sort());
    const templateId = view.templates.find((t) => t.code === "D")!.id;
    const place = (departmentId: string) =>
      as(manager, () => placeUnitShift({ departmentId, userId: mine.workers[0].id, date, templateId }));

    const placed = await place(mine.departmentId);
    expect(placed).toMatchObject({ ok: true });
    await expect(place(other.departmentId)).rejects.toThrow("FORBIDDEN");
    if (!placed.ok) return;
    const remove = (departmentId: string) =>
      as(manager, () => removeUnitShift({ departmentId, shiftId: placed.shift.id, version: 0 }));
    await expect(remove(other.departmentId)).rejects.toThrow("FORBIDDEN");
    expect(await remove(mine.departmentId)).toMatchObject({ ok: true });

    await expect(
      as(manager, () => setUnitNeed({ templateId, date, role: "RN", count: 1, expected: null }))
    ).rejects.toThrow("FORBIDDEN");
  });

  it("sees and decides swap requests for their unit only", async () => {
    const own = await pendingGiveaway(mine);
    const theirs = await pendingGiveaway(other);
    const listed = (await as(manager, listPendingShiftSwapApprovals)).map((r) => r.id);
    expect(listed).toContain(own.request.id);
    expect(listed).not.toContain(theirs.request.id);

    const notFound = { ok: false, error: "Request not found." };
    expect(await as(manager, () => approveShiftSwapRequest(theirs.request.id))).toEqual(notFound);
    expect(await as(manager, () => denyShiftSwapRequest(theirs.request.id, "Unit is short"))).toEqual(notFound);
    expect(await as(manager, () => approveShiftSwapRequest(own.request.id))).toEqual({ ok: true });
    expect(await db.shift.findUnique({ where: { id: own.shift.id } })).toMatchObject({ assignedWorkerId: own.to.id });
    const log = await db.shiftActivity.findFirst({ where: { shiftId: own.shift.id } });
    expect(log?.details).toContain("approved by Mona Manager (Manager)");

    // Past decisions are scoped the same way.
    await db.shiftSwapRequest.update({
      where: { id: theirs.request.id },
      data: { status: "DENIED", approvedAt: new Date(), denialReason: "Unit is short" },
    });
    const decided = (await as(manager, listDecidedShiftSwaps)).map((r) => r.id);
    expect(decided).toContain(own.request.id);
    expect(decided).not.toContain(theirs.request.id);
  });

  it("is told when a swap in their unit needs approval, and not about another unit's", async () => {
    for (const f of [mine, other]) {
      const { request, to } = await pendingGiveaway(f);
      await db.shiftSwapRequest.update({ where: { id: request.id }, data: { status: "PENDING_ACCEPT" } });
      expect(await as(to, () => acceptShiftSwapRequest(request.id))).toEqual({ ok: true });
    }
    expect(await db.notification.count({ where: { userId: manager.id, type: "SWAP_APPROVAL_NEEDED" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: clerk.id } })).toBe(0);
  });

  it("can't award, run the callout, pick staff, record a sick call or add accounts", async () => {
    const shift = await createShift(mine);
    const worker = mine.workers[0].id;
    const attempts: (() => Promise<unknown>)[] = [
      () => assignWorker(shift.id, worker),
      () => stopCallout(shift.id),
      () => addToCallout(shift.id, [worker]),
      () => recordSickCall({ shiftId: shift.id, expectedVersion: 0 }),
      () => createStaffMember({}, "MANAGER"),
    ];
    for (const attempt of attempts) await expect(as(manager, attempt)).rejects.toThrow("FORBIDDEN");
  });

  it("reads only their unit's shifts", async () => {
    const own = await createShift(mine);
    const theirs = await createShift(other);
    const seen = await db.shift.findMany({
      where: shiftListWhere({ id: manager.id, role: "MANAGER" }, { id: { in: [own.id, theirs.id] } }),
    });
    expect(seen.map((s) => s.id)).toEqual([own.id]);
  });
});

describe("a scheduled unit clerk", () => {
  it("is booked on the unit's grid as a clerk, and gives the shift to another clerk but not a nurse", async () => {
    const date = hospitalDate(new Date(Date.now() + 12 * 24 * 3_600_000));
    const view = (await loadUnitSchedule(mine.departmentId, date.slice(0, 7)))!;
    const templateId = view.templates.find((t) => t.code === "D")!.id;
    const placed = await as(manager, () =>
      placeUnitShift({ departmentId: mine.departmentId, userId: clerk.id, date, templateId })
    );
    expect(placed).toMatchObject({ ok: true });
    if (!placed.ok) return;
    const giveShiftId = placed.shift.id;
    expect(await db.shift.findUnique({ where: { id: giveShiftId } })).toMatchObject({ roleNeeded: "Unit Clerk" });

    const offeredTo = await as(clerk, () => listUnitGiveawayCandidates(giveShiftId));
    expect(offeredTo.map((c) => c.userId)).toEqual([secondClerk.id]);

    const give = (targetUserId: string) =>
      as(clerk, () => createShiftSwapRequest({ kind: "GIVEAWAY", giveShiftId, targetUserId }));
    expect(await give(mine.workers[0].id)).toMatchObject({ ok: false });
    expect(await give(secondClerk.id)).toMatchObject({ ok: true });
    const request = await db.shiftSwapRequest.findFirstOrThrow({ where: { giveShiftId } });
    expect(await as(secondClerk, () => acceptShiftSwapRequest(request.id))).toEqual({ ok: true });
    expect(await as(manager, () => approveShiftSwapRequest(request.id))).toEqual({ ok: true });
    expect(await db.shift.findUnique({ where: { id: giveShiftId } })).toMatchObject({ assignedWorkerId: secondClerk.id });
  });
});

describe("unit clerk and nurse", () => {
  it("can't change a shift or see swap approvals", async () => {
    const shift = await createShift(mine);
    const attempts: (() => Promise<unknown>)[] = [
      () => editShiftTime({ shiftId: shift.id, startsAt: shift.startsAt, endsAt: shift.endsAt, expectedVersion: 0 }),
      () => cancelShift(shift.id, 0),
      () => placeUnitShift({}),
      () => removeUnitShift({}),
      () => listPendingShiftSwapApprovals(),
      () => addToCallout(shift.id, [mine.workers[0].id]),
    ];
    for (const user of [clerk, mine.workers[1]]) {
      for (const attempt of attempts) await expect(as(user, attempt)).rejects.toThrow("FORBIDDEN");
    }
  });
});

describe("hand-picking staff for a callout", () => {
  it("contacts chosen people from any unit once, and never someone who already answered", async () => {
    const shift = await createShift(mine);
    const [inUnit, declined] = mine.workers;
    // Someone from another unit with the same clinical position.
    const float = other.workers[0];
    await db.user.update({ where: { id: float.id }, data: { position: mine.position } });
    await db.shiftDecline.create({ data: { shiftId: shift.id, userId: declined.id, source: "IN_APP" } });

    const ids = (await listHandPickCandidates(shift.id)).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([inUnit.id, float.id]));
    expect(ids).not.toContain(declined.id);
    // Wrong position for this shift.
    expect(ids).not.toContain(other.workers[1].id);

    const pick = () => as(mine.sarah, () => addToCallout(shift.id, [float.id, declined.id, other.workers[1].id]));
    expect(await pick()).toEqual({ ok: true, names: [float.name] });
    expect(await pick()).toMatchObject({ ok: false });
    expect(await db.notification.count({ where: { shiftId: shift.id } })).toBe(1);
    expect(await db.outreachAttempt.findMany({ where: { shiftId: shift.id } })).toMatchObject([
      { userId: float.id, tier: 0, channel: "IN_APP" },
    ]);
    // Picked, not assigned.
    expect(await db.shift.findUnique({ where: { id: shift.id } })).toMatchObject({ status: "OPEN" });
  });

  it("contacts nobody once the shift is no longer open", async () => {
    const shift = await createShift(mine, { status: "ASSIGNED", assignedWorkerId: mine.workers[0].id });
    const result = await as(mine.sarah, () => addToCallout(shift.id, [mine.workers[1].id]));
    expect(result).toMatchObject({ ok: false });
    expect(await db.outreachAttempt.count({ where: { shiftId: shift.id } })).toBe(0);
  });
});
