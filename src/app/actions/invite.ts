"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { writeAudit } from "@/lib/audit";
import { STAFF_PAGE_ROLES } from "@/lib/roles/access-role";
import { hashInviteToken } from "@/lib/staff/invite";
import { validateNewPassword, type PasswordErrors } from "@/lib/staff/password";

/**
 * The public end of a set-password link (`/set-password?token=...`). No
 * session: the token is the credential. It works once, only before it
 * expires, only for an active account that still has no password.
 */

export type SetPasswordResult =
  | { ok: true; email: string }
  | { ok: false; fieldErrors: PasswordErrors }
  | { ok: false; reason: "LINK_INVALID" };

const schema = z.object({
  token: z.string().min(1).max(200),
  password: z.string().max(1000),
  confirm: z.string().max(1000),
});

export async function setPasswordWithInvite(raw: unknown): Promise<SetPasswordResult> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "LINK_INVALID" };
  const { token, password, confirm } = parsed.data;

  const fieldErrors = validateNewPassword(password, confirm);
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const tokenHash = hashInviteToken(token);
  const passwordHash = await bcrypt.hash(password, 12);

  const outcome = await guardedTransaction<string, "LINK_INVALID">(async (tx) => {
    const user = await tx.user.findUnique({
      where: { inviteTokenHash: tokenHash },
      select: { id: true, email: true, hospitalId: true },
    });
    if (!user) throw new Rollback("LINK_INVALID");
    // Conditional: the link is used exactly once, even by two tabs at once.
    const used = await tx.user.updateMany({
      where: {
        id: user.id,
        inviteTokenHash: tokenHash,
        inviteExpiresAt: { gt: new Date() },
        password: null,
        deactivatedAt: null,
        role: { in: [...STAFF_PAGE_ROLES] },
      },
      data: { password: passwordHash, inviteTokenHash: null, inviteExpiresAt: null },
    });
    if (used.count !== 1) throw new Rollback("LINK_INVALID");
    await writeAudit(tx, {
      actorId: user.id,
      action: "STAFF_PASSWORD_SET",
      targetType: "User",
      targetId: user.id,
      hospitalId: user.hospitalId,
    });
    return user.email;
  });
  if (!outcome.ok) return { ok: false, reason: "LINK_INVALID" };
  return { ok: true, email: outcome.value };
}
