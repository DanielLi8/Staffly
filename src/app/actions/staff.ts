"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { writeAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { SHIFT_REOPENED_ACTION } from "@/lib/shifts/conflict";
import {
  STAFF_MESSAGES,
  validateStaffInput,
  type StaffFieldErrors,
  type StaffFormInput,
  type StaffRecord,
} from "@/lib/staff/validation";
import { isStaffPageRole, STAFF_PAGE_ROLES } from "@/lib/roles/access-role";
import { DEACTIVATION_REASONS, splitUpcomingShifts, type UpcomingShift } from "@/lib/staff/accounts";
import { appBaseUrl, inviteUrl, newInvite } from "@/lib/staff/invite";

/**
 * The Staff page's writes (`/admin/workers`). Any ADMIN may add a staff
 * member (a nurse or aide, a manager or a unit clerk), edit their record (position, seniority, phone, Team Lead,
 * department memberships), hand them a set-password link, and deactivate or
 * reactivate them.
 *
 * Routine bad input and races come back as typed results, never throws (a
 * thrown server-action error reaches the user as an opaque digest). Auth
 * failures still throw. Every change writes an `AuditLog` row in the same
 * transaction.
 */

export type StaffActionResult =
  | { ok: true; id: string }
  | { ok: false; fieldErrors: StaffFieldErrors; formError?: string };

/** A set-password link, shown to the admin once. */
export interface InviteLink {
  url: string;
  expiresAt: Date;
  /** Whether it was also emailed to them (only when email is configured). */
  emailed: boolean;
}

export type CreateStaffResult =
  | { ok: true; id: string; invite: InviteLink }
  | { ok: false; fieldErrors: StaffFieldErrors; formError?: string };

const formSchema = z.object({
  name: z.string(),
  email: z.string().optional(),
  employeeId: z.string(),
  position: z.string(),
  primaryDepartmentId: z.string(),
  hireDate: z.string(),
  seniorityRank: z.string(),
  phone: z.string(),
  isTeamLead: z.boolean(),
  memberships: z.array(z.object({ departmentId: z.string().min(1), title: z.string() })).max(50),
});

/** Never ADMIN: a staffing scheduler account can't be created from the Staff page. */
const accessRoleSchema = z.enum(STAFF_PAGE_ROLES);

const INVALID_REQUEST = {
  ok: false,
  fieldErrors: {},
  formError: "Something in the form couldn't be read. Reload the page and try again.",
} as const;
const NOT_FOUND = {
  ok: false,
  fieldErrors: {},
  formError: "This staff member no longer exists.",
} as const;

function revalidateStaff(userId?: string) {
  revalidatePath("/admin/workers");
  if (userId) revalidatePath(`/admin/workers/${userId}`);
}

/**
 * The cross-row checks validation can't do alone: every department exists and
 * the employee ID isn't someone else's.
 */
async function checkAgainstOthers(record: StaffRecord, selfId: string | null): Promise<StaffFieldErrors> {
  const errors: StaffFieldErrors = {};
  const departmentIds = record.memberships.map((m) => m.departmentId);
  if (departmentIds.length > 0) {
    const found = await db.department.count({ where: { id: { in: departmentIds } } });
    if (found !== departmentIds.length) errors.memberships = STAFF_MESSAGES.membershipUnknownDepartment;
  }
  if (record.employeeId) {
    const taken = await db.user.findFirst({
      where: { employeeId: record.employeeId, ...(selfId ? { id: { not: selfId } } : {}) },
      select: { id: true },
    });
    if (taken) errors.employeeId = STAFF_MESSAGES.employeeIdTaken;
  }
  return errors;
}

/** A unique-constraint race the pre-checks lost, mapped back onto its field. */
function uniqueViolation(err: unknown): StaffFieldErrors | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return null;
  const target = String((err.meta as { target?: unknown } | undefined)?.target ?? "");
  if (target.includes("email")) return { email: STAFF_MESSAGES.emailTaken };
  if (target.includes("employeeId")) return { employeeId: STAFF_MESSAGES.employeeIdTaken };
  return null;
}

async function primaryDepartmentName(record: StaffRecord): Promise<string | null> {
  if (!record.primaryDepartmentId) return null;
  const dept = await db.department.findUnique({ where: { id: record.primaryDepartmentId }, select: { name: true } });
  return dept?.name ?? null;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Email the set-password link when email is configured. Never fails the caller. */
async function emailInvite(to: string, name: string, url: string): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  await sendEmail({
    to,
    subject: "Set your Staffly password",
    html:
      `<p>Hi ${escapeHtml(name)},</p>` +
      `<p>You've been added to Staffly. Set your password to sign in:</p>` +
      `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>` +
      `<p>The link works once and expires in 7 days.</p>`,
  });
  return true;
}

/**
 * Add a new staff member. They have no password: the result carries a
 * one-time set-password link for the admin to hand them (and it is emailed to
 * them when email is configured).
 */
export async function createStaffMember(raw: unknown, rawAccessRole: unknown = "STAFF"): Promise<CreateStaffResult> {
  const session = await requireAuth("ADMIN");

  const parsed = formSchema.safeParse(raw);
  const access = accessRoleSchema.safeParse(rawAccessRole);
  if (!parsed.success || !access.success) return INVALID_REQUEST;
  const accessRole = access.data;
  const validation = validateStaffInput(parsed.data as StaffFormInput, { requireEmail: true, accessRole });
  if (!validation.ok) return { ok: false, fieldErrors: validation.fieldErrors };
  const record = validation.record;

  const errors = await checkAgainstOthers(record, null);
  const emailTaken = await db.user.findUnique({ where: { email: record.email! }, select: { id: true } });
  if (emailTaken) errors.email = STAFF_MESSAGES.emailTaken;
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };

  const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { hospitalId: true } });
  const department = await primaryDepartmentName(record);
  const invite = newInvite(new Date());

  let created: { id: string };
  try {
    created = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: record.name,
          email: record.email!,
          password: null,
          role: accessRole,
          employeeId: record.employeeId,
          position: record.position,
          department,
          hireDate: record.hireDate,
          seniorityRank: record.seniorityRank,
          // Typed in by an admin, so not verified: they verify it themselves
          // on their Profile before any text or call goes to it.
          phone: record.phone,
          phoneVerifiedAt: null,
          isTeamLead: record.isTeamLead,
          hospitalId: actor?.hospitalId ?? null,
          inviteTokenHash: invite.tokenHash,
          inviteExpiresAt: invite.expiresAt,
          departmentMemberships: { create: record.memberships },
        },
        select: { id: true },
      });
      await writeAudit(tx, {
        actorId: session.user.id,
        action: "STAFF_CREATED",
        targetType: "User",
        targetId: user.id,
        hospitalId: actor?.hospitalId,
        metadata: {
          name: record.name,
          email: record.email,
          role: accessRole,
          position: record.position,
          departmentIds: record.memberships.map((m) => m.departmentId),
        },
      });
      return user;
    });
  } catch (err) {
    const fieldErrors = uniqueViolation(err);
    if (fieldErrors) return { ok: false, fieldErrors };
    throw err;
  }

  const url = inviteUrl(appBaseUrl(), invite.token);
  const emailed = await emailInvite(record.email!, record.name, url);
  revalidateStaff(created.id);
  return { ok: true, id: created.id, invite: { url, expiresAt: invite.expiresAt, emailed } };
}

export type CreateInviteResult =
  | { ok: true; invite: InviteLink }
  | { ok: false; reason: "NOT_FOUND" | "HAS_PASSWORD" | "DEACTIVATED" };

/**
 * A fresh set-password link for someone who still has no password (the first
 * was lost or expired). It replaces the old link, which stops working.
 */
export async function createStaffInvite(userId: unknown): Promise<CreateInviteResult> {
  const session = await requireAuth("ADMIN");
  if (typeof userId !== "string" || !userId) return { ok: false, reason: "NOT_FOUND" };

  const invite = newInvite(new Date());
  const outcome = await guardedTransaction<{ email: string; name: string }, CreateInviteResult>(async (tx) => {
    const issued = await tx.user.updateMany({
      where: { id: userId, role: { in: [...STAFF_PAGE_ROLES] }, password: null, deactivatedAt: null },
      data: { inviteTokenHash: invite.tokenHash, inviteExpiresAt: invite.expiresAt },
    });
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, email: true, name: true, deactivatedAt: true, hospitalId: true },
    });
    if (!user || !isStaffPageRole(user.role)) throw new Rollback({ ok: false, reason: "NOT_FOUND" });
    if (issued.count !== 1) {
      throw new Rollback({ ok: false, reason: user.deactivatedAt ? "DEACTIVATED" : "HAS_PASSWORD" });
    }
    await writeAudit(tx, {
      actorId: session.user.id,
      action: "STAFF_INVITE_CREATED",
      targetType: "User",
      targetId: userId,
      hospitalId: user.hospitalId,
      metadata: { expiresAt: invite.expiresAt.toISOString() },
    });
    return { email: user.email, name: user.name };
  });
  if (!outcome.ok) return outcome.result;

  const url = inviteUrl(appBaseUrl(), invite.token);
  const emailed = await emailInvite(outcome.value.email, outcome.value.name, url);
  revalidateStaff(userId);
  return { ok: true, invite: { url, expiresAt: invite.expiresAt, emailed } };
}

/**
 * Edit a staff record: profile fields, phone, Team Lead and department
 * memberships.
 *
 * Optimistic concurrency: the write lands only if the record is unchanged
 * since the editor was rendered (`expectedUpdatedAt`), so of two admins saving
 * the same person, the second is told who changed it instead of silently
 * overwriting them. Any other write to the person (verifying their phone,
 * deactivation) also moves `updatedAt`, so it can't be overwritten either.
 *
 * Phone: a number that changes is no longer verified (texts and calls to it
 * stop until they verify it on their Profile); an unchanged one keeps its
 * status.
 */
export async function updateStaffMember(
  userId: unknown,
  raw: unknown,
  expectedUpdatedAt: unknown
): Promise<StaffActionResult> {
  const session = await requireAuth("ADMIN");

  const parsed = formSchema.safeParse(raw);
  const expected = typeof expectedUpdatedAt === "string" ? new Date(expectedUpdatedAt) : null;
  if (typeof userId !== "string" || !userId || !parsed.success || !expected || Number.isNaN(expected.getTime())) {
    return INVALID_REQUEST;
  }
  const existing = await db.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      hospitalId: true,
      phone: true,
      updatedAt: true,
      departmentMemberships: { select: { departmentId: true, title: true } },
    },
  });
  if (!existing || !isStaffPageRole(existing.role)) return NOT_FOUND;
  // What the record needs depends on the stored access role, never on the client's.
  const validation = validateStaffInput(parsed.data as StaffFormInput, { requireEmail: false, accessRole: existing.role });
  if (!validation.ok) return { ok: false, fieldErrors: validation.fieldErrors };
  const record = validation.record;
  if (existing.updatedAt.getTime() !== expected.getTime()) return staleRecord(userId, expected);

  const errors = await checkAgainstOthers(record, userId);
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };

  const department = await primaryDepartmentName(record);
  const wanted = new Map(record.memberships.map((m) => [m.departmentId, m.title]));
  const removed = existing.departmentMemberships.filter((m) => !wanted.has(m.departmentId));
  const phoneChanged = record.phone !== existing.phone;

  let outcome;
  try {
    outcome = await guardedTransaction<void, "CHANGED">(async (tx) => {
      // Conditional on the version the editor saw. It also takes the row lock
      // that keeps the membership writes below to one admin at a time.
      const won = await tx.user.updateMany({
        where: { id: userId, role: existing.role, updatedAt: expected },
        data: {
          name: record.name,
          employeeId: record.employeeId,
          position: record.position,
          department,
          hireDate: record.hireDate,
          seniorityRank: record.seniorityRank,
          isTeamLead: record.isTeamLead,
          ...(phoneChanged ? { phone: record.phone, phoneVerifiedAt: null } : {}),
        },
      });
      if (won.count !== 1) throw new Rollback("CHANGED");

      if (removed.length > 0) {
        await tx.departmentMembership.deleteMany({
          where: { userId, departmentId: { in: removed.map((m) => m.departmentId) } },
        });
      }
      for (const m of record.memberships) {
        await tx.departmentMembership.upsert({
          where: { departmentId_userId: { departmentId: m.departmentId, userId } },
          update: { title: m.title },
          create: { departmentId: m.departmentId, userId, title: m.title },
        });
      }
      await writeAudit(tx, {
        actorId: session.user.id,
        action: "STAFF_UPDATED",
        targetType: "User",
        targetId: userId,
        hospitalId: existing.hospitalId,
        metadata: {
          position: record.position,
          seniorityRank: record.seniorityRank,
          isTeamLead: record.isTeamLead,
          phoneChanged,
          memberships: record.memberships.map((m) => ({ departmentId: m.departmentId, title: m.title })),
          removedDepartmentIds: removed.map((m) => m.departmentId),
        },
      });
    });
  } catch (err) {
    const fieldErrors = uniqueViolation(err);
    if (fieldErrors) return { ok: false, fieldErrors };
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      // A department deleted between the check and the write.
      return { ok: false, fieldErrors: { memberships: STAFF_MESSAGES.membershipUnknownDepartment } };
    }
    throw err;
  }
  if (!outcome.ok) return staleRecord(userId, expected);

  revalidateStaff(userId);
  return { ok: true, id: userId };
}

/** The losing editor's message: who changed the record since they opened it, when we know. */
async function staleRecord(userId: string, since: Date): Promise<StaffActionResult> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user || !isStaffPageRole(user.role)) return NOT_FOUND;
  const last = await db.auditLog.findFirst({
    where: { targetType: "User", targetId: userId, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { actorId: true },
  });
  const actor = last ? await db.user.findUnique({ where: { id: last.actorId }, select: { name: true } }) : null;
  const who = actor ? `${actor.name} just changed this record` : "This record changed after you opened it";
  return {
    ok: false,
    fieldErrors: {},
    formError: `${who}. Reload the page to see the latest, then make your change again.`,
  };
}

export type DeactivateStaffResult =
  | {
      ok: true;
      /** Their assigned shifts that hadn't started: now OPEN for bidding, outreach not restarted. */
      reopened: UpcomingShift[];
      /** An assigned shift already under way stays theirs. */
      underWay: UpcomingShift[];
      bidsWithdrawn: number;
      swapRequestsCancelled: number;
    }
  | { ok: false; reason: "NOT_FOUND" | "ALREADY_DEACTIVATED" | "INVALID_REASON" };

const deactivateSchema = z.object({
  userId: z.string().min(1),
  reason: z.enum(DEACTIVATION_REASONS),
});

function toUpcoming(s: { id: string; startsAt: Date; endsAt: Date; department: { name: string } }): UpcomingShift {
  return { id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, departmentName: s.department.name };
}

/**
 * Deactivate an account (never a hard delete), in one transaction:
 *
 * - The account is flipped first. That row lock is what serializes this with
 *   an award, a bid or a swap approval in flight for them (each takes
 *   `lockActiveAccount` first): those either commit before and are cleaned up
 *   below, or find the account deactivated and refuse.
 * - Assigned shifts that haven't started are reopened (OPEN, no assignee,
 *   `version` bumped) so they show in the admin's open-shift queue and take
 *   bids. Their callout is marked stopped rather than restarted: deactivating
 *   someone must never page a department by itself, and the admin decides how
 *   to cover each shift. A shift already under way stays assigned.
 * - Pending bids are withdrawn, open swap / giveaway requests on either side
 *   cancelled, and any unused set-password link revoked.
 *
 * From then on their session stops working (see `getSession`), the cascade
 * skips them, every bid channel refuses them and outreach already queued for
 * them is dropped at send time.
 */
export async function deactivateStaffMember(raw: unknown): Promise<DeactivateStaffResult> {
  const session = await requireAuth("ADMIN");
  const parsed = deactivateSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "INVALID_REASON" };
  const { userId, reason } = parsed.data;

  const target = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, hospitalId: true, name: true },
  });
  if (!target || !isStaffPageRole(target.role)) return { ok: false, reason: "NOT_FOUND" };
  const admin = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true } });
  const adminName = admin?.name ?? "an admin";

  type Done = Extract<DeactivateStaffResult, { ok: true }>;
  const outcome = await guardedTransaction<Done, "ALREADY_DEACTIVATED">(async (tx) => {
    const now = new Date();
    const flipped = await tx.user.updateMany({
      where: { id: userId, deactivatedAt: null },
      data: { deactivatedAt: now, deactivationReason: reason, inviteTokenHash: null, inviteExpiresAt: null },
    });
    if (flipped.count === 0) throw new Rollback("ALREADY_DEACTIVATED");

    const assigned = await tx.shift.findMany({
      where: { assignedWorkerId: userId, status: "ASSIGNED", endsAt: { gt: now } },
      // Id order, like swap approval, so two writers never lock shifts in opposite orders.
      orderBy: { id: "asc" },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        department: { select: { name: true } },
        campaign: { select: { id: true } },
      },
    });
    const { toReopen, underWay } = splitUpcomingShifts(assigned, now);

    const reopened: UpcomingShift[] = [];
    for (const shift of toReopen) {
      const opened = await tx.shift.updateMany({
        where: { id: shift.id, status: "ASSIGNED", assignedWorkerId: userId },
        data: { status: "OPEN", assignedWorkerId: null, version: { increment: 1 } },
      });
      // Moved or cancelled by someone else since the read: no longer theirs.
      if (opened.count !== 1) continue;

      await tx.shiftBid.updateMany({
        where: { shiftId: shift.id, workerId: userId },
        data: { status: "NOT_SELECTED" },
      });
      await tx.shiftActivity.create({
        data: {
          shiftId: shift.id,
          actorId: session.user.id,
          action: SHIFT_REOPENED_ACTION,
          details: `Reopened for bidding: ${target.name} was deactivated by ${adminName}. Outreach was not restarted.`,
        },
      });
      if (shift.campaign) {
        // Filled -> stopped: outreach is over and nobody holds the shift now,
        // so the callout panel reads "Outreach stopped ... Bidding is still open."
        await tx.calloutCampaign.updateMany({ where: { shiftId: shift.id, endedAt: null }, data: { endedAt: now } });
        await tx.calloutCampaign.updateMany({
          where: { shiftId: shift.id },
          data: { status: "CANCELLED", filledAt: null },
        });
        await tx.shiftActivity.create({
          data: {
            shiftId: shift.id,
            actorId: session.user.id,
            action: "CALLOUT_STOPPED",
            details: "Shift reopened after its assignee was deactivated; outreach was not restarted. Bidding is open.",
          },
        });
      }
      reopened.push(toUpcoming(shift));
    }

    const bids = await tx.shiftBid.deleteMany({ where: { workerId: userId, status: "PENDING" } });
    const swaps = await tx.shiftSwapRequest.updateMany({
      where: {
        OR: [{ requesterId: userId }, { targetUserId: userId }],
        status: { in: ["PENDING_ACCEPT", "ACCEPTED", "PENDING_APPROVAL"] },
      },
      data: { status: "CANCELLED" },
    });
    await writeAudit(tx, {
      actorId: session.user.id,
      action: "STAFF_DEACTIVATED",
      targetType: "User",
      targetId: userId,
      hospitalId: target.hospitalId,
      metadata: {
        reason,
        reopenedShiftIds: reopened.map((s) => s.id),
        underWayShiftIds: underWay.map((s) => s.id),
        bidsWithdrawn: bids.count,
        swapRequestsCancelled: swaps.count,
      },
    });
    return {
      ok: true,
      reopened,
      underWay: underWay.map(toUpcoming),
      bidsWithdrawn: bids.count,
      swapRequestsCancelled: swaps.count,
    };
  });
  if (!outcome.ok) return { ok: false, reason: outcome.result };

  revalidateStaff(userId);
  if (outcome.value.reopened.length > 0) {
    revalidatePath("/admin");
    revalidatePath("/admin/shifts");
    for (const s of outcome.value.reopened) revalidatePath(`/admin/shifts/${s.id}`);
  }
  return outcome.value;
}

export type ReactivateStaffResult = { ok: true } | { ok: false; reason: "NOT_FOUND" | "NOT_DEACTIVATED" };

/**
 * Restore a deactivated account. Their old password (if any) works again; a
 * person who never set one needs a new set-password link. Shifts reopened by
 * the deactivation stay open.
 */
export async function reactivateStaffMember(userId: unknown): Promise<ReactivateStaffResult> {
  const session = await requireAuth("ADMIN");
  if (typeof userId !== "string" || !userId) return { ok: false, reason: "NOT_FOUND" };

  const target = await db.user.findUnique({ where: { id: userId }, select: { role: true, hospitalId: true } });
  if (!target || !isStaffPageRole(target.role)) return { ok: false, reason: "NOT_FOUND" };

  const outcome = await guardedTransaction<void, "NOT_DEACTIVATED">(async (tx) => {
    const flipped = await tx.user.updateMany({
      where: { id: userId, deactivatedAt: { not: null } },
      data: { deactivatedAt: null, deactivationReason: null },
    });
    if (flipped.count === 0) throw new Rollback("NOT_DEACTIVATED");
    await writeAudit(tx, {
      actorId: session.user.id,
      action: "STAFF_REACTIVATED",
      targetType: "User",
      targetId: userId,
      hospitalId: target.hospitalId,
    });
  });
  if (!outcome.ok) return { ok: false, reason: outcome.result };

  revalidateStaff(userId);
  return { ok: true };
}
