import { createHash, randomBytes } from "node:crypto";
import type { Role } from "@prisma/client";
import { isStaffPageRole } from "@/lib/roles/access-role";

/**
 * Set-password links for people an admin adds on the Staff page. A new hire
 * starts with no password (never a shared default), so the admin hands them
 * a one-time link instead: `/set-password?token=...`.
 *
 * Only a SHA-256 of the token is stored (`User.inviteTokenHash`), so a database
 * read can't be turned into a working link. A new link replaces the old one,
 * using it clears it, and deactivation clears it. Pure apart from the RNG.
 */

export const INVITE_TTL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface NewInvite {
  /** Goes in the link, and nowhere else. */
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newInvite(now: Date): NewInvite {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashInviteToken(token), expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS) };
}

export function inviteUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/set-password?token=${encodeURIComponent(token)}`;
}

/** The app's public origin, for links that leave the app (email, copy-paste). */
export function appBaseUrl(): string {
  return process.env.NEXTAUTH_URL || "http://localhost:3000";
}

/** Whether a set-password link can still be used right now, judged from the account it points at. */
export function inviteUsable(
  user: { password: string | null; deactivatedAt: Date | null; inviteExpiresAt: Date | null; role: Role } | null,
  now: Date
): boolean {
  return (
    user !== null &&
    isStaffPageRole(user.role) &&
    user.password === null &&
    user.deactivatedAt === null &&
    user.inviteExpiresAt !== null &&
    user.inviteExpiresAt > now
  );
}
