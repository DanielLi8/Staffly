/**
 * Whether a staff member's clinical position qualifies them for a shift's
 * required role. Pure and dependency-free so it can back both callout
 * candidate selection (`src/lib/callout/campaign.ts`) and bid eligibility
 * (`src/lib/outreach/accept.ts`) with one definition of "qualified."
 *
 * `Shift.roleNeeded` and `User.position` are both picked from the canonical
 * position list (`src/lib/staff/positions.ts`) by plain name ("Registered
 * Nurse"), but older rows may hold legacy free text, carry a trailing "(RN)",
 * or differ in case/spacing. Normalization strips those rather than trusting
 * the two fields to agree byte for byte.
 *
 * A staff member's Lead RN / Team Lead tag (`User.isTeamLead`) never factors
 * into this comparison - it is an orthogonal attribute layered on top of
 * position, not a different position.
 */

/**
 * Names that mean a role now stored under another name. Personal Support Worker
 * and Certified Nursing Assistant became one role, Healthcare Aide (Wei,
 * 2026-12-22); rows were migrated, this covers any legacy text left behind.
 */
const ROLE_ALIASES: Record<string, string> = {
  "personal support worker": "healthcare aide",
  psw: "healthcare aide",
  "certified nursing assistant": "healthcare aide",
  cna: "healthcare aide",
  "health care aide": "healthcare aide",
  hca: "healthcare aide",
};

/** Strips a trailing " (ABBR)", normalizes case/whitespace and folds old role names for comparison. */
export function normalizeRoleLabel(label: string): string {
  const plain = label
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return ROLE_ALIASES[plain] ?? plain;
}

/**
 * Whether `position` qualifies for `roleNeeded`. A missing position fails
 * closed - an unrecorded clinical position is never treated as a match, since
 * this gate exists specifically to stop unqualified staff from being paged or
 * allowed to bid.
 */
export function positionMatchesRole(position: string | null | undefined, roleNeeded: string): boolean {
  if (!position) return false;
  return normalizeRoleLabel(position) === normalizeRoleLabel(roleNeeded);
}
