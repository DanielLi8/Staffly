import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { assignWorker, cancelShift } from "@/app/actions/shifts";
import { approveShiftSwapRequest } from "@/app/actions/shift-swap-approvals";
import { deactivateStaffMember, updateStaffMember } from "@/app/actions/staff";
import { updateDepartment } from "@/app/actions/departments";
import { setPasswordWithInvite } from "@/app/actions/invite";
import { submitBid } from "@/lib/outreach/accept";
import { markCampaignFilled } from "@/lib/callout/campaign";
import { dispatchOutreach, loadOutreachShift, NO_TIER } from "@/lib/outreach";
import { newInvite } from "@/lib/staff/invite";
import type { StaffFormInput } from "@/lib/staff/validation";
import { as, cleanup, createFixtures, createShift, ROUNDS, wins, type RaceFixtures } from "./race-helpers";

/**
 * Staff management against real Postgres: deactivating someone at the same
 * moment as an award, a bid, a swap approval or a cancel; two admins editing
 * one record or one department; a set-password link used twice. Each race
 * runs ROUNDS times and asserts the one invariant that matters - above all,
 * that a deactivated person never ends up holding a future shift or a live
 * bid, and that a reopened shift's callout never reads "filled".
 */

let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("staff", 4);
});

afterAll(async () => {
  if (f) {
    const ids = [f.sarah.id, f.james.id, ...f.workers.map((w) => w.id)];
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { targetId: { in: ids } }] } });
    await db.auditLog.deleteMany({ where: { targetId: f.departmentId } });
  }
  await cleanup(f);
  await db.$disconnect();
});

/** Put a worker back to active between rounds (the state a fresh round starts from). */
async function reactivate(userId: string) {
  await db.user.update({ where: { id: userId }, data: { deactivatedAt: null, deactivationReason: null } });
}

function deactivate(userId: string, admin = f.sarah) {
  return as(admin, () => deactivateStaffMember({ userId, reason: "Resigned" }));
}

describe("S1: an admin awards a shift while another deactivates the bidder", () => {
  it("never leaves a deactivated person holding it, and its callout never reads filled", async () => {
    const [a] = f.workers;
    const outcomes = new Set<string>();
    for (let round = 0; round < ROUNDS; round++) {
      await reactivate(a.id);
      const shift = await createShift(f, { hoursAhead: 30 });
      await db.shiftBid.create({ data: { shiftId: shift.id, workerId: a.id } });
      await db.calloutCampaign.create({ data: { shiftId: shift.id, status: "RUNNING", tier1EnteredAt: new Date() } });

      // Stagger the award a little on some rounds so both orders get exercised.
      const award$ = () => as(f.james, () => assignWorker(shift.id, a.id));
      const delay = [null, 0, 1, 3][round % 4];
      const [award, deactivation] = await Promise.all([
        delay === null ? award$() : new Promise((r) => setTimeout(r, delay)).then(award$),
        deactivate(a.id),
      ]);

      expect(deactivation.ok).toBe(true);
      const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id }, include: { campaign: true } });
      // Whatever the order, the shift is open and nobody's.
      expect(after.status).toBe("OPEN");
      expect(after.assignedWorkerId).toBeNull();
      expect(after.campaign?.status).not.toBe("FILLED");

      if (award.ok) {
        // Award first: deactivation saw it and reopened it.
        outcomes.add("awarded-then-reopened");
        expect(deactivation.ok && deactivation.reopened.map((s) => s.id)).toContain(shift.id);
        expect(after.version).toBe(2);
        expect(after.campaign?.status).toBe("CANCELLED");
        const reopened = await db.shiftActivity.findFirstOrThrow({
          where: { shiftId: shift.id, action: "SHIFT_REOPENED" },
          include: { actor: true },
        });
        expect(reopened.actor.name).toBe(f.sarah.name);
      } else {
        // Deactivation first: the award is refused and says why.
        outcomes.add("refused");
        expect(award).toEqual({ ok: false, error: `${a.name} was just deactivated, so they can't be awarded this shift.` });
        expect(after.version).toBe(0);
        expect(await db.shiftBid.count({ where: { shiftId: shift.id, workerId: a.id } })).toBe(0);
      }
    }
    // Which orders occur is up to the scheduler; the invariants above hold for each.
    expect(outcomes.size).toBeGreaterThan(0);
  });

  it("an award's late 'filled' step can't mark a shift filled after deactivation reopened it", async () => {
    // The interleaving S1 rarely hits: the award commits, the deactivation
    // commits (reopening the shift), and only then does the award close its callout.
    const [a] = f.workers;
    await reactivate(a.id);
    const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id, hoursAhead: 30 });
    await db.calloutCampaign.create({ data: { shiftId: shift.id, status: "RUNNING", tier1EnteredAt: new Date() } });
    expect((await deactivate(a.id)).ok).toBe(true);

    await markCampaignFilled(shift.id, { actorId: f.james.id });

    const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id }, include: { campaign: true } });
    expect(after.status).toBe("OPEN");
    expect(after.campaign).toMatchObject({ status: "CANCELLED", filledAt: null });
  });

  it("an award after the deactivation committed is refused with the reason", async () => {
    const [a] = f.workers;
    await reactivate(a.id);
    const shift = await createShift(f, { hoursAhead: 30 });
    await db.shiftBid.create({ data: { shiftId: shift.id, workerId: a.id } });
    expect((await deactivate(a.id)).ok).toBe(true);

    expect(await as(f.james, () => assignWorker(shift.id, a.id))).toEqual({
      ok: false,
      error: `${a.name} was just deactivated, so they can't be awarded this shift.`,
    });
    expect(await db.shift.findUniqueOrThrow({ where: { id: shift.id } })).toMatchObject({ status: "OPEN", version: 0 });
  });
});

describe("S2: a worker bids (by text) while an admin deactivates them", () => {
  it("never leaves a pending bid from a deactivated person", async () => {
    const [, b] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      await reactivate(b.id);
      const shift = await createShift(f, { hoursAhead: 30 });

      const [bid, deactivation] = await Promise.all([
        submitBid({ shiftId: shift.id, workerId: b.id, scope: "FULL", source: "SMS" }),
        deactivate(b.id),
      ]);

      expect(deactivation.ok).toBe(true);
      if (!bid.ok) expect(bid.reason).toBe("ACCOUNT_DEACTIVATED");
      // Bid first -> withdrawn by the deactivation; deactivation first -> refused.
      expect(await db.shiftBid.count({ where: { shiftId: shift.id, workerId: b.id, status: "PENDING" } })).toBe(0);
    }
  });
});

describe("S3: an admin approves a giveaway to someone another admin is deactivating", () => {
  it("never hands the shift to the deactivated person", async () => {
    const [giver, , taker] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      await reactivate(taker.id);
      const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: giver.id, hoursAhead: 30 });
      const request = await db.shiftSwapRequest.create({
        data: {
          requesterId: giver.id,
          giveShiftId: shift.id,
          kind: "GIVEAWAY",
          targetUserId: taker.id,
          status: "PENDING_APPROVAL",
          respondedAt: new Date(),
        },
      });

      const [approval, deactivation] = await Promise.all([
        as(f.james, () => approveShiftSwapRequest(request.id)),
        deactivate(taker.id),
      ]);

      expect(deactivation.ok).toBe(true);
      const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id } });
      expect(after.assignedWorkerId).not.toBe(taker.id);
      const req = await db.shiftSwapRequest.findUniqueOrThrow({ where: { id: request.id } });
      if (approval.ok) {
        // Approved first: the taker got it, then deactivation reopened it.
        expect(req.status).toBe("APPROVED");
        expect(after).toMatchObject({ status: "OPEN", assignedWorkerId: null });
      } else {
        // Deactivated first: the request was cancelled and the giver keeps the shift.
        expect(req.status).toBe("CANCELLED");
        expect(after).toMatchObject({ status: "ASSIGNED", assignedWorkerId: giver.id });
        expect(approval.error).toMatch(/was just deactivated|cancel/i);
      }
    }
  });
});

describe("S4: two admins deactivate the same person", () => {
  it("deactivates once: one audit row, each shift reopened once", async () => {
    const [, , , d] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      await reactivate(d.id);
      const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: d.id, hoursAhead: 40 });
      const since = new Date();

      const results = await Promise.all([deactivate(d.id, f.sarah), deactivate(d.id, f.james)]);

      expect(wins(results)).toBe(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "ALREADY_DEACTIVATED" });
      expect(
        await db.auditLog.count({ where: { targetId: d.id, action: "STAFF_DEACTIVATED", createdAt: { gte: since } } })
      ).toBe(1);
      expect(await db.shiftActivity.count({ where: { shiftId: shift.id, action: "SHIFT_REOPENED" } })).toBe(1);
      expect(await db.shift.findUniqueOrThrow({ where: { id: shift.id } })).toMatchObject({
        status: "OPEN",
        version: 1,
      });
    }
  });
});

describe("S5: an admin cancels a shift while another deactivates its assignee", () => {
  it("one of them changes the shift; a refused cancel says it was reopened and by whom", async () => {
    const [a] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      await reactivate(a.id);
      const shift = await createShift(f, { status: "ASSIGNED", assignedWorkerId: a.id, hoursAhead: 30 });

      const [cancel, deactivation] = await Promise.all([
        as(f.james, () => cancelShift(shift.id, shift.version)),
        deactivate(a.id),
      ]);

      expect(deactivation.ok).toBe(true);
      const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id } });
      if (cancel.ok) {
        expect(after.status).toBe("CANCELLED");
        expect(deactivation.ok && deactivation.reopened.map((r) => r.id)).not.toContain(shift.id);
      } else {
        expect(after).toMatchObject({ status: "OPEN", assignedWorkerId: null });
        expect(deactivation.ok && deactivation.reopened.map((r) => r.id)).toContain(shift.id);
        expect(cancel.error).toContain(`This shift was just reopened: ${f.sarah.name} deactivated the person it was assigned to.`);
      }
    }
  });
});

describe("S6: two admins save the same staff record", () => {
  it("one save lands; the other is told who changed it", async () => {
    const [, b] = f.workers;
    const form = (title: string): StaffFormInput => ({
      name: b.name,
      employeeId: "",
      position: "Registered Nurse",
      primaryDepartmentId: f.departmentId,
      hireDate: "",
      seniorityRank: "",
      phone: "",
      isTeamLead: false,
      memberships: [{ departmentId: f.departmentId, title }],
    });
    for (let round = 0; round < ROUNDS; round++) {
      const seen = (await db.user.findUniqueOrThrow({ where: { id: b.id } })).updatedAt.toISOString();

      const results = await Promise.all([
        as(f.sarah, () => updateStaffMember(b.id, form(`Sarah ${round}`), seen)),
        as(f.james, () => updateStaffMember(b.id, form(`James ${round}`), seen)),
      ]);

      expect(wins(results)).toBe(1);
      const sarahWon = results[0].ok;
      const loser = results[sarahWon ? 1 : 0];
      const winnerName = sarahWon ? f.sarah.name : f.james.name;
      expect(loser).toEqual({
        ok: false,
        fieldErrors: {},
        formError: `${winnerName} just changed this record. Reload the page to see the latest, then make your change again.`,
      });
      const membership = await db.departmentMembership.findUniqueOrThrow({
        where: { departmentId_userId: { departmentId: f.departmentId, userId: b.id } },
      });
      expect(membership.title).toBe(sarahWon ? `Sarah ${round}` : `James ${round}`);
    }
  });

  it("a changed number is saved unverified; an unchanged one stays verified", async () => {
    const [, b] = f.workers;
    const verifiedAt = new Date("2026-06-01T00:00:00Z");
    await db.user.update({ where: { id: b.id }, data: { phone: "+14165550142", phoneVerifiedAt: verifiedAt } });
    const base: StaffFormInput = {
      name: b.name,
      employeeId: "",
      position: "Registered Nurse",
      primaryDepartmentId: "",
      hireDate: "",
      seniorityRank: "",
      phone: "+1 416 555 0142",
      isTeamLead: false,
      memberships: [{ departmentId: f.departmentId, title: "RN" }],
    };
    const seen = async () => (await db.user.findUniqueOrThrow({ where: { id: b.id } })).updatedAt.toISOString();

    expect(await as(f.sarah, async () => updateStaffMember(b.id, base, await seen()))).toEqual({ ok: true, id: b.id });
    expect(await db.user.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ phoneVerifiedAt: verifiedAt });

    await as(f.sarah, async () => updateStaffMember(b.id, { ...base, phone: "+14165550143" }, await seen()));
    expect(await db.user.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({
      phone: "+14165550143",
      phoneVerifiedAt: null,
    });
  });
});

describe("S7: two admins edit the same department", () => {
  it("one edit lands; the other is told who changed it, to what", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const dept = await db.department.findUniqueOrThrow({ where: { id: f.departmentId } });
      const was = { name: dept.name, code: dept.code, wing: dept.wing, iconKey: dept.iconKey };
      const edit = (wing: string) => ({ name: dept.name, code: `RS${round}`, wing, iconKey: dept.iconKey });

      const results = await Promise.all([
        as(f.sarah, () => updateDepartment(dept.id, edit("Sarah wing"), was)),
        as(f.james, () => updateDepartment(dept.id, edit("James wing"), was)),
      ]);

      expect(wins(results)).toBe(1);
      const sarahWon = results[0].ok;
      const after = await db.department.findUniqueOrThrow({ where: { id: dept.id } });
      expect(after.wing).toBe(sarahWon ? "Sarah wing" : "James wing");
      expect(results[sarahWon ? 1 : 0]).toMatchObject({
        ok: false,
        formError: expect.stringContaining(`${sarahWon ? f.sarah.name : f.james.name} just changed this department`),
      });
    }
  });
});

describe("S8: a set-password link used from two tabs at once", () => {
  it("sets the password exactly once", async () => {
    const [, , c] = f.workers;
    for (let round = 0; round < ROUNDS; round++) {
      const invite = newInvite(new Date());
      await db.user.update({
        where: { id: c.id },
        data: { password: null, deactivatedAt: null, inviteTokenHash: invite.tokenHash, inviteExpiresAt: invite.expiresAt },
      });

      const results = await Promise.all([
        setPasswordWithInvite({ token: invite.token, password: "first password", confirm: "first password" }),
        setPasswordWithInvite({ token: invite.token, password: "second password", confirm: "second password" }),
      ]);

      expect(wins(results)).toBe(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "LINK_INVALID" });
      const after = await db.user.findUniqueOrThrow({ where: { id: c.id } });
      expect(after.password).not.toBeNull();
      expect(after.inviteTokenHash).toBeNull();
    }
  }, 60_000); // 2 x bcrypt cost 12 per round, run one after the other: about 5 s on CI.

  it("a deactivated person's link stops working", async () => {
    const [, , c] = f.workers;
    const invite = newInvite(new Date());
    await db.user.update({
      where: { id: c.id },
      data: { password: null, deactivatedAt: null, inviteTokenHash: invite.tokenHash, inviteExpiresAt: invite.expiresAt },
    });
    expect((await deactivate(c.id)).ok).toBe(true);
    expect(await setPasswordWithInvite({ token: invite.token, password: "a password", confirm: "a password" })).toEqual({
      ok: false,
      reason: "LINK_INVALID",
    });
    await reactivate(c.id);
  });
});

describe("outreach queued before a deactivation", () => {
  it("is dropped at send time", async () => {
    const [a] = f.workers;
    await reactivate(a.id);
    const shift = await createShift(f, { hoursAhead: 30 });
    const outreachShift = (await loadOutreachShift(shift.id))!;
    const recipient = await db.user.findUniqueOrThrow({ where: { id: a.id } });
    // The tier was loaded while they were active; they are deactivated before it sends.
    expect((await deactivate(a.id)).ok).toBe(true);

    const sent = await dispatchOutreach(outreachShift, [recipient], { tier: NO_TIER });

    expect(sent).toBe(0);
    expect(await db.outreachAttempt.count({ where: { shiftId: shift.id, userId: a.id } })).toBe(0);
  });
});
