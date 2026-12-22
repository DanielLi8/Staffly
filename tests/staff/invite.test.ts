import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Set-password links (src/lib/staff/invite.ts) and their public action
 * (src/app/actions/invite.ts): only a hash is stored, a link works once,
 * before it expires, for an active account that has no password yet.
 */
const db = vi.hoisted(() => {
  const client = {
    user: { findUnique: vi.fn(), updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation((work: (tx: typeof client) => unknown) => work(client));
  return client;
});
vi.mock("@/lib/db", () => ({ db }));

import bcrypt from "bcryptjs";
import { hashInviteToken, inviteUrl, inviteUsable, newInvite, INVITE_TTL_DAYS } from "@/lib/staff/invite";
import { PASSWORD_MESSAGES, validateNewPassword } from "@/lib/staff/password";
import { splitUpcomingShifts } from "@/lib/staff/accounts";
import { setPasswordWithInvite } from "@/app/actions/invite";

const NOW = new Date("2026-12-20T15:00:00Z");
const DAY = 86_400_000;

describe("newInvite", () => {
  it("makes a long random token, stores only its hash, and expires in a week", () => {
    const a = newInvite(NOW);
    const b = newInvite(NOW);
    expect(a.token).not.toBe(b.token);
    expect(a.token.length).toBeGreaterThanOrEqual(43); // 32 random bytes, base64url
    expect(a.tokenHash).toBe(hashInviteToken(a.token));
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.expiresAt.getTime() - NOW.getTime()).toBe(INVITE_TTL_DAYS * DAY);
  });

  it("builds the link on the app origin", () => {
    expect(inviteUrl("https://staffly.example/", "a-b_c")).toBe("https://staffly.example/set-password?token=a-b_c");
  });
});

describe("inviteUsable", () => {
  const pending = { role: "STAFF" as const, password: null, deactivatedAt: null, inviteExpiresAt: new Date(NOW.getTime() + DAY) };

  it("is usable only for an active, password-less STAFF account before expiry", () => {
    expect(inviteUsable(pending, NOW)).toBe(true);
    expect(inviteUsable(null, NOW)).toBe(false);
    expect(inviteUsable({ ...pending, password: "hash" }, NOW)).toBe(false);
    expect(inviteUsable({ ...pending, deactivatedAt: NOW }, NOW)).toBe(false);
    expect(inviteUsable({ ...pending, inviteExpiresAt: NOW }, NOW)).toBe(false);
    expect(inviteUsable({ ...pending, role: "ADMIN" }, NOW)).toBe(false);
  });
});

describe("validateNewPassword", () => {
  it("wants 8+ characters, at most 72 bytes, typed the same twice", () => {
    expect(validateNewPassword("short", "short")).toEqual({ password: PASSWORD_MESSAGES.tooShort });
    expect(validateNewPassword("é".repeat(37), "é".repeat(37))).toEqual({ password: PASSWORD_MESSAGES.tooLong });
    expect(validateNewPassword("long enough", "long enougj")).toEqual({ confirm: PASSWORD_MESSAGES.mismatch });
    expect(validateNewPassword("long enough", "long enough")).toEqual({});
  });
});

describe("splitUpcomingShifts", () => {
  it("reopens what hasn't started and keeps a shift under way", () => {
    const later = { id: "later", startsAt: new Date(NOW.getTime() + 60_000) };
    const now = { id: "now", startsAt: NOW };
    const started = { id: "started", startsAt: new Date(NOW.getTime() - 60_000) };
    expect(splitUpcomingShifts([later, now, started], NOW)).toEqual({ toReopen: [later], underWay: [now, started] });
  });
});

describe("setPasswordWithInvite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ id: "u1", email: "j@h.ca", hospitalId: "h1" });
    db.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it("sets a bcrypt password, burns the link and audits it", async () => {
    const result = await setPasswordWithInvite({ token: "tok", password: "correct horse", confirm: "correct horse" });
    expect(result).toEqual({ ok: true, email: "j@h.ca" });
    expect(db.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { inviteTokenHash: hashInviteToken("tok") } })
    );
    const write = db.user.updateMany.mock.calls[0][0];
    expect(write.where).toMatchObject({
      id: "u1",
      inviteTokenHash: hashInviteToken("tok"),
      inviteExpiresAt: { gt: expect.any(Date) },
      password: null,
      deactivatedAt: null,
      role: { in: ["STAFF", "MANAGER", "UNIT_CLERK"] },
    });
    expect(write.data).toMatchObject({ inviteTokenHash: null, inviteExpiresAt: null });
    expect(await bcrypt.compare("correct horse", write.data.password)).toBe(true);
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "STAFF_PASSWORD_SET", actorId: "u1" });
  });

  it("refuses an unknown, used, expired or deactivated link the same way", async () => {
    db.user.findUnique.mockResolvedValueOnce(null);
    expect(await setPasswordWithInvite({ token: "x", password: "correct horse", confirm: "correct horse" })).toEqual({
      ok: false,
      reason: "LINK_INVALID",
    });
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await setPasswordWithInvite({ token: "x", password: "correct horse", confirm: "correct horse" })).toEqual({
      ok: false,
      reason: "LINK_INVALID",
    });
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("returns password field errors without touching the database", async () => {
    expect(await setPasswordWithInvite({ token: "x", password: "short", confirm: "short" })).toEqual({
      ok: false,
      fieldErrors: { password: PASSWORD_MESSAGES.tooShort },
    });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});
