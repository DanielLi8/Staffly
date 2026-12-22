import { normalizeRoleLabel } from "@/lib/shifts/role-match";

/**
 * Swaps and giveaways stay within one discipline (Wei, 2026-12-22): RN to RN,
 * RPN to RPN, aide to aide. PURE. Compares the two people's `User.position`; a
 * missing position fails closed. The Team Lead tag is not a discipline.
 */
export function sameDiscipline(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  return normalizeRoleLabel(a) === normalizeRoleLabel(b);
}

export interface SwapPerson {
  name: string;
  position: string | null;
}

const positionOf = (p: SwapPerson) => p.position?.trim() || "no position recorded";

/** Why these two can't trade shifts, or null when they can. */
export function disciplineMismatch(requester: SwapPerson, target: SwapPerson): string | null {
  if (sameDiscipline(requester.position, target.position)) return null;
  return `Swaps and giveaways must stay within one role: ${requester.name} (${positionOf(requester)}), ${target.name} (${positionOf(target)}).`;
}
