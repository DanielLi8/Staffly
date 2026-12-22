import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

/**
 * The Staff page's server actions against a mocked Prisma client: who may call
 * them (any ADMIN) and the typed failures they return instead of throwing.
 * The races themselves run against real Postgres in tests/db/staff.race.db.test.ts.
 */

const db = vi.hoisted(() => {
  const fn = () => vi.fn();
  const client = {
    user: { findUnique: fn(), findFirst: fn(), create: fn(), update: fn(), updateMany: fn() },
    department: {
      count: fn(),
      findUnique: fn(),
      findFirst: fn(),
      create: fn(),
      update: fn(),
      updateMany: fn(),
      aggregate: fn(),
    },
    departmentMembership: { deleteMany: fn(), upsert: fn() },
    shift: { findMany: fn(), updateMany: fn() },
    shiftBid: { deleteMany: fn(), updateMany: fn() },
    shiftActivity: { create: fn() },
    calloutCampaign: { updateMany: fn() },
    shiftSwapRequest: { updateMany: fn() },
    auditLog: { create: fn(), findFirst: fn() },
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation((work: (tx: typeof client) => unknown) => work(client));
  return client;
});
vi.mock("@/lib/db", () => ({ db }));

const requireAuth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireAuth }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  createStaffInvite,
  createStaffMember,
  deactivateStaffMember,
  reactivateStaffMember,
  updateStaffMember,
} from "@/app/actions/staff";
import { createDepartment, updateDepartment } from "@/app/actions/departments";
import { STAFF_MESSAGES, type StaffFormInput } from "@/lib/staff/validation";
import { DEPARTMENT_MESSAGES } from "@/lib/departments/validation";
import { hashInviteToken } from "@/lib/staff/invite";

const ADMIN = { user: { id: "admin-2", role: "ADMIN", email: "sarah@staffly.com", name: "Sarah" } };

function form(overrides: Partial<StaffFormInput> = {}): StaffFormInput {
  return {
    name: "Jordan Lee",
    email: "jordan.lee@hospital.ca",
    employeeId: "",
    position: "Personal Support Worker",
    primaryDepartmentId: "",
    hireDate: "2026-11-02",
    seniorityRank: "",
    phone: "",
    isTeamLead: false,
    memberships: [{ departmentId: "dept-er", title: "PSW" }],
    ...overrides,
  };
}

function uniqueError(target: string) {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "5.22.0",
    meta: { target: [target] },
  });
}

function resetDb() {
  for (const model of Object.values(db)) {
    if (typeof model === "function") continue;
    for (const method of Object.values(model)) (method as ReturnType<typeof vi.fn>).mockReset();
  }
  // Defaults: every referenced department exists, nothing is taken.
  db.department.count.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(where.id.in.length)
  );
  db.department.findUnique.mockResolvedValue({ name: "Emergency Department", hospitalId: "h1" });
  db.user.findFirst.mockResolvedValue(null);
  db.auditLog.create.mockResolvedValue({});
}

beforeEach(() => {
  resetDb();
  requireAuth.mockReset();
});

describe("createStaffMember", () => {
  it("propagates a non-ADMIN rejection and writes nothing", async () => {
    requireAuth.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(createStaffMember(form())).rejects.toThrow("FORBIDDEN");
    expect(requireAuth).toHaveBeenCalledWith("ADMIN");
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("returns field errors for invalid input without touching the DB", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    const result = await createStaffMember(form({ position: "Nurse", email: "" }));
    expect(result).toEqual({
      ok: false,
      fieldErrors: { email: STAFF_MESSAGES.emailRequired, position: STAFF_MESSAGES.positionRequired },
    });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it("returns a typed failure for a malformed payload", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    const result = await createStaffMember({ name: 42 });
    expect(result).toMatchObject({ ok: false, formError: expect.any(String) });
  });

  it("reports a taken email, an unknown department and a taken employee ID", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValueOnce({ id: "someone" });
    db.department.count.mockResolvedValue(0);
    db.user.findFirst.mockResolvedValue({ id: "other" });
    const result = await createStaffMember(form({ employeeId: "E-7" }));
    expect(result).toEqual({
      ok: false,
      fieldErrors: {
        email: STAFF_MESSAGES.emailTaken,
        memberships: STAFF_MESSAGES.membershipUnknownDepartment,
        employeeId: STAFF_MESSAGES.employeeIdTaken,
      },
    });
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("creates a password-less STAFF account with an unverified phone, a set-password link and an audit row", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ hospitalId: "h1" });
    db.user.create.mockResolvedValue({ id: "new-user" });

    const result = await createStaffMember(form({ phone: "+1 416 555 0199" }));

    expect(result).toMatchObject({ ok: true, id: "new-user", invite: { emailed: false } });
    const data = db.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      name: "Jordan Lee",
      email: "jordan.lee@hospital.ca",
      password: null,
      role: "STAFF",
      position: "Personal Support Worker",
      department: "Emergency Department",
      hireDate: new Date(Date.UTC(2026, 10, 2)),
      phone: "+14165550199",
      phoneVerifiedAt: null,
      hospitalId: "h1",
      departmentMemberships: { create: [{ departmentId: "dept-er", title: "PSW" }] },
    });
    // Only the hash is stored; the link carries the token that hashes to it.
    if (!result.ok) throw new Error("expected ok");
    const token = new URL(result.invite.url).searchParams.get("token")!;
    expect(data.inviteTokenHash).toBe(hashInviteToken(token));
    expect(data.inviteTokenHash).not.toContain(token);
    expect(data.inviteExpiresAt).toEqual(result.invite.expiresAt);
    expect(result.invite.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({
      actorId: "admin-2",
      action: "STAFF_CREATED",
      targetType: "User",
      targetId: "new-user",
    });
  });

  it("maps a lost unique race back onto the email field", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockRejectedValue(uniqueError("email"));
    expect(await createStaffMember(form())).toEqual({ ok: false, fieldErrors: { email: STAFF_MESSAGES.emailTaken } });
  });
});

describe("createStaffInvite", () => {
  it("replaces the link of a person with no password", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.user.findUnique.mockResolvedValue({
      role: "STAFF",
      email: "j@h.ca",
      name: "Jordan",
      deactivatedAt: null,
      hospitalId: "h1",
    });
    const result = await createStaffInvite("u1");
    expect(result).toMatchObject({ ok: true, invite: { emailed: false } });
    expect(db.user.updateMany.mock.calls[0][0].where).toEqual({
      id: "u1",
      role: { in: ["STAFF", "MANAGER", "UNIT_CLERK"] },
      password: null,
      deactivatedAt: null,
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "STAFF_INVITE_CREATED" });
  });

  it("refuses someone who already has a password, or is deactivated", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.updateMany.mockResolvedValue({ count: 0 });
    db.user.findUnique.mockResolvedValue({ role: "STAFF", deactivatedAt: null });
    expect(await createStaffInvite("u1")).toEqual({ ok: false, reason: "HAS_PASSWORD" });
    db.user.findUnique.mockResolvedValue({ role: "STAFF", deactivatedAt: new Date() });
    expect(await createStaffInvite("u1")).toEqual({ ok: false, reason: "DEACTIVATED" });
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });
});

describe("updateStaffMember", () => {
  const updatedAt = new Date("2026-12-01T10:00:00.123Z");
  const SEEN = updatedAt.toISOString();
  const existing = {
    role: "STAFF",
    hospitalId: "h1",
    phone: "+14165550101",
    updatedAt,
    departmentMemberships: [
      { departmentId: "dept-er", title: "RN" },
      { departmentId: "dept-icu", title: "RN" },
    ],
  };

  beforeEach(() => {
    db.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it("propagates a non-ADMIN rejection", async () => {
    requireAuth.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(updateStaffMember("u1", form(), SEEN)).rejects.toThrow("FORBIDDEN");
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("returns a NOT_FOUND-style failure for a missing or non-STAFF target", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue({ ...existing, role: "ADMIN" });
    const result = await updateStaffMember("u1", form(), SEEN);
    expect(result).toMatchObject({ ok: false, formError: "This staff member no longer exists." });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an employee ID someone else has", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue(existing);
    db.user.findFirst.mockResolvedValue({ id: "other" });
    const result = await updateStaffMember("u1", form({ employeeId: "E-1" }), SEEN);
    expect(result).toEqual({ ok: false, fieldErrors: { employeeId: STAFF_MESSAGES.employeeIdTaken } });
    expect(db.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { employeeId: "E-1", id: { not: "u1" } } })
    );
  });

  it("replaces memberships, leaves an unchanged phone alone and audits the change", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue(existing);

    const result = await updateStaffMember(
      "u1",
      form({
        position: "Registered Practical Nurse",
        phone: "+1 (416) 555-0101",
        memberships: [
          { departmentId: "dept-er", title: "Charge RPN" },
          { departmentId: "dept-med", title: "Float RPN" },
        ],
      }),
      SEEN
    );

    expect(result).toEqual({ ok: true, id: "u1" });
    const write = db.user.updateMany.mock.calls[0][0];
    expect(write.where).toEqual({ id: "u1", role: "STAFF", updatedAt });
    expect(write.data).toMatchObject({ position: "Registered Practical Nurse" });
    expect(write.data).not.toHaveProperty("phone");
    expect(write.data).not.toHaveProperty("phoneVerifiedAt");
    expect(db.departmentMembership.deleteMany).toHaveBeenCalledWith({
      where: { userId: "u1", departmentId: { in: ["dept-icu"] } },
    });
    expect(db.departmentMembership.upsert).toHaveBeenCalledTimes(2);
    expect(db.departmentMembership.upsert.mock.calls[1][0]).toMatchObject({
      where: { departmentId_userId: { departmentId: "dept-med", userId: "u1" } },
      create: { departmentId: "dept-med", userId: "u1", title: "Float RPN" },
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "STAFF_UPDATED", targetId: "u1" });
  });

  it("saves a changed number unverified", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue(existing);
    await updateStaffMember("u1", form({ phone: "+14165550999" }), SEEN);
    expect(db.user.updateMany.mock.calls[0][0].data).toMatchObject({ phone: "+14165550999", phoneVerifiedAt: null });
  });

  it("clearing the number clears its verification too", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue(existing);
    await updateStaffMember("u1", form({ phone: "" }), SEEN);
    expect(db.user.updateMany.mock.calls[0][0].data).toMatchObject({ phone: null, phoneVerifiedAt: null });
  });

  it("refuses a save based on a stale record and names who changed it", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique
      .mockResolvedValueOnce({ ...existing, updatedAt: new Date(updatedAt.getTime() + 5000) })
      .mockResolvedValueOnce({ role: "STAFF" })
      .mockResolvedValueOnce({ name: "James Okafor" });
    db.auditLog.findFirst.mockResolvedValue({ actorId: "admin-james" });

    const result = await updateStaffMember("u1", form(), SEEN);

    expect(result).toEqual({
      ok: false,
      fieldErrors: {},
      formError: "James Okafor just changed this record. Reload the page to see the latest, then make your change again.",
    });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("rolls back when the conditional write loses a race", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce({ role: "STAFF" });
    db.user.updateMany.mockResolvedValue({ count: 0 });
    db.auditLog.findFirst.mockResolvedValue(null);

    const result = await updateStaffMember("u1", form(), SEEN);

    expect(result).toMatchObject({ ok: false, formError: expect.stringContaining("changed after you opened it") });
    expect(db.departmentMembership.upsert).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("refuses a missing or malformed version", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    expect(await updateStaffMember("u1", form(), undefined)).toMatchObject({ ok: false, formError: expect.any(String) });
    expect(await updateStaffMember("u1", form(), "not a date")).toMatchObject({ ok: false });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});

describe("deactivateStaffMember", () => {
  const target = { role: "STAFF", hospitalId: "h1", name: "Maria Santos" };
  const HOUR = 3_600_000;

  function shift(id: string, startOffsetHours: number, campaign = true) {
    const startsAt = new Date(Date.now() + startOffsetHours * HOUR);
    return {
      id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 12 * HOUR),
      department: { name: "ICU" },
      campaign: campaign ? { id: `c-${id}` } : null,
    };
  }

  beforeEach(() => {
    db.user.findUnique.mockResolvedValueOnce(target).mockResolvedValueOnce({ name: "Sarah Chen" });
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.shift.findMany.mockResolvedValue([]);
    db.shift.updateMany.mockResolvedValue({ count: 1 });
    db.shiftBid.updateMany.mockResolvedValue({ count: 1 });
    db.shiftBid.deleteMany.mockResolvedValue({ count: 0 });
    db.shiftSwapRequest.updateMany.mockResolvedValue({ count: 0 });
    db.calloutCampaign.updateMany.mockResolvedValue({ count: 1 });
    db.shiftActivity.create.mockResolvedValue({});
  });

  it("propagates a non-ADMIN rejection", async () => {
    requireAuth.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(deactivateStaffMember({ userId: "u1", reason: "Resigned" })).rejects.toThrow("FORBIDDEN");
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an unknown reason", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    expect(await deactivateStaffMember({ userId: "u1", reason: "Vibes" })).toEqual({
      ok: false,
      reason: "INVALID_REASON",
    });
  });

  it("returns NOT_FOUND for a non-STAFF account", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockReset().mockResolvedValue({ role: "ADMIN", hospitalId: "h1" });
    expect(await deactivateStaffMember({ userId: "u1", reason: "Resigned" })).toEqual({
      ok: false,
      reason: "NOT_FOUND",
    });
  });

  it("reports ALREADY_DEACTIVATED when the conditional update loses, touching nothing else", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await deactivateStaffMember({ userId: "u1", reason: "Resigned" })).toEqual({
      ok: false,
      reason: "ALREADY_DEACTIVATED",
    });
    expect(db.shift.findMany).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("flips the account first, revoking any set-password link", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    await deactivateStaffMember({ userId: "u1", reason: "End of contract" });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1", deactivatedAt: null },
      data: {
        deactivatedAt: expect.any(Date),
        deactivationReason: "End of contract",
        inviteTokenHash: null,
        inviteExpiresAt: null,
      },
    });
    expect(db.user.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.shift.findMany.mock.invocationCallOrder[0]);
  });

  it("reopens assigned shifts that haven't started, stops their callout, and keeps one under way", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    const future = shift("s-future", 24);
    const noCampaign = shift("s-direct", 48, false);
    const underWay = shift("s-now", -2);
    db.shift.findMany.mockResolvedValue([future, noCampaign, underWay]);

    const result = await deactivateStaffMember({ userId: "u1", reason: "Resigned" });

    expect(result).toMatchObject({
      ok: true,
      reopened: [
        { id: "s-future", departmentName: "ICU" },
        { id: "s-direct", departmentName: "ICU" },
      ],
      underWay: [{ id: "s-now" }],
    });
    expect(db.shift.updateMany).toHaveBeenCalledTimes(2);
    expect(db.shift.updateMany).toHaveBeenCalledWith({
      where: { id: "s-future", status: "ASSIGNED", assignedWorkerId: "u1" },
      data: { status: "OPEN", assignedWorkerId: null, version: { increment: 1 } },
    });
    expect(db.shiftBid.updateMany).toHaveBeenCalledWith({
      where: { shiftId: "s-future", workerId: "u1" },
      data: { status: "NOT_SELECTED" },
    });
    // Only the shift with a callout has one to mark stopped; nothing is restarted.
    const campaignWrites = db.calloutCampaign.updateMany.mock.calls.map((c) => c[0]);
    expect(campaignWrites.every((w) => w.where.shiftId === "s-future")).toBe(true);
    expect(campaignWrites).toContainEqual({ where: { shiftId: "s-future" }, data: { status: "CANCELLED", filledAt: null } });
    const activities = db.shiftActivity.create.mock.calls.map((c) => c[0].data);
    expect(activities).toContainEqual(
      expect.objectContaining({
        shiftId: "s-direct",
        action: "SHIFT_REOPENED",
        details: "Reopened for bidding: Maria Santos was deactivated by Sarah Chen. Outreach was not restarted.",
      })
    );
    expect(activities).toContainEqual(expect.objectContaining({ shiftId: "s-future", action: "CALLOUT_STOPPED" }));
    expect(activities.filter((a) => a.shiftId === "s-now")).toEqual([]);
  });

  it("skips a shift that stopped being theirs since the read", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.shift.findMany.mockResolvedValue([shift("s1", 24)]);
    db.shift.updateMany.mockResolvedValue({ count: 0 });
    const result = await deactivateStaffMember({ userId: "u1", reason: "Resigned" });
    expect(result).toMatchObject({ ok: true, reopened: [] });
    expect(db.shiftActivity.create).not.toHaveBeenCalled();
  });

  it("withdraws pending bids, cancels open swaps and audits", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.shiftBid.deleteMany.mockResolvedValue({ count: 2 });
    db.shiftSwapRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await deactivateStaffMember({ userId: "u1", reason: "End of contract" });

    expect(result).toEqual({ ok: true, reopened: [], underWay: [], bidsWithdrawn: 2, swapRequestsCancelled: 1 });
    expect(db.shiftBid.deleteMany).toHaveBeenCalledWith({ where: { workerId: "u1", status: "PENDING" } });
    expect(db.shiftSwapRequest.updateMany.mock.calls[0][0]).toMatchObject({
      where: {
        OR: [{ requesterId: "u1" }, { targetUserId: "u1" }],
        status: { in: ["PENDING_ACCEPT", "ACCEPTED", "PENDING_APPROVAL"] },
      },
      data: { status: "CANCELLED" },
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: "STAFF_DEACTIVATED",
      metadata: { reason: "End of contract", bidsWithdrawn: 2, swapRequestsCancelled: 1, reopenedShiftIds: [] },
    });
  });
});

describe("reactivateStaffMember", () => {
  it("propagates a non-ADMIN rejection", async () => {
    requireAuth.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(reactivateStaffMember("u1")).rejects.toThrow("FORBIDDEN");
  });

  it("returns NOT_DEACTIVATED for an active account", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue({ role: "STAFF", hospitalId: "h1" });
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await reactivateStaffMember("u1")).toEqual({ ok: false, reason: "NOT_DEACTIVATED" });
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("clears the deactivation and audits it", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.user.findUnique.mockResolvedValue({ role: "STAFF", hospitalId: "h1" });
    db.user.updateMany.mockResolvedValue({ count: 1 });
    expect(await reactivateStaffMember("u1")).toEqual({ ok: true });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1", deactivatedAt: { not: null } },
      data: { deactivatedAt: null, deactivationReason: null },
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "STAFF_REACTIVATED" });
  });
});

describe("department actions", () => {
  const dept = { name: "Oncology", code: "onc", wing: "", iconKey: "heart" };
  const was = { name: "Oncology", code: "ONC", wing: null, iconKey: "star" };

  it("propagate a non-ADMIN rejection", async () => {
    requireAuth.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(createDepartment(dept)).rejects.toThrow("FORBIDDEN");
    await expect(updateDepartment("d1", dept, was)).rejects.toThrow("FORBIDDEN");
    expect(db.department.create).not.toHaveBeenCalled();
  });

  it("refuses a code another department has", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique.mockResolvedValue({ id: "d-other" });
    expect(await createDepartment(dept)).toEqual({ ok: false, fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken } });
  });

  it("creates at the end of the list and audits it", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique.mockResolvedValue(null);
    db.user.findUnique.mockResolvedValue({ hospitalId: "h1" });
    db.department.aggregate.mockResolvedValue({ _max: { sortOrder: 6 } });
    db.department.create.mockResolvedValue({ id: "d-new" });

    expect(await createDepartment(dept)).toEqual({ ok: true, id: "d-new" });
    expect(db.department.create.mock.calls[0][0].data).toEqual({
      name: "Oncology",
      code: "ONC",
      wing: null,
      iconKey: "heart",
      sortOrder: 7,
      hospitalId: "h1",
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "DEPARTMENT_CREATED", targetId: "d-new" });
  });

  it("updates conditionally on the values the form was opened with", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique.mockResolvedValue({ hospitalId: "h1" });
    db.department.findFirst.mockResolvedValue(null);
    db.department.updateMany.mockResolvedValue({ count: 1 });
    expect(await updateDepartment("d1", dept, was)).toEqual({ ok: true, id: "d1" });
    expect(db.department.updateMany).toHaveBeenCalledWith({
      where: { id: "d1", ...was },
      data: { name: "Oncology", code: "ONC", wing: null, iconKey: "heart" },
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "DEPARTMENT_UPDATED" });
  });

  it("tells the loser of an edit race who changed the department, and writes nothing", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique
      .mockResolvedValueOnce({ hospitalId: "h1" })
      .mockResolvedValueOnce({ name: "Cancer Care", code: "CC" });
    db.department.findFirst.mockResolvedValue(null);
    db.department.updateMany.mockResolvedValue({ count: 0 });
    db.auditLog.findFirst.mockResolvedValue({ actorId: "admin-james" });
    db.user.findUnique.mockResolvedValue({ name: "James Okafor" });

    const result = await updateDepartment("d1", dept, was);

    expect(result).toMatchObject({
      ok: false,
      formError: expect.stringContaining("James Okafor just changed this department to Cancer Care (CC)"),
    });
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("returns a typed failure for a department that no longer exists", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique.mockResolvedValue(null);
    expect(await updateDepartment("gone", dept, was)).toMatchObject({
      ok: false,
      formError: "This department no longer exists.",
    });
  });

  it("maps a lost code race to the code field", async () => {
    requireAuth.mockResolvedValue(ADMIN);
    db.department.findUnique.mockResolvedValue({ hospitalId: "h1" });
    db.department.findFirst.mockResolvedValue(null);
    db.department.updateMany.mockRejectedValue(uniqueError("code"));
    expect(await updateDepartment("d1", dept, was)).toEqual({
      ok: false,
      fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken },
    });
  });
});
