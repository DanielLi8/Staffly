/**
 * The reason a manager gives when denying a swap or giveaway. PURE, and shared
 * so the form blocks a bad reason with the same message the server returns.
 */
export const DENIAL_REASON_MAX = 300;

export type DenialReasonCheck = { ok: true; reason: string } | { ok: false; error: string };

export function checkDenialReason(raw: unknown): DenialReasonCheck {
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (!reason) return { ok: false, error: "Give a reason for denying this request." };
  if (reason.length > DENIAL_REASON_MAX) {
    return { ok: false, error: `Keep the reason to ${DENIAL_REASON_MAX} characters or fewer.` };
  }
  return { ok: true, reason };
}
