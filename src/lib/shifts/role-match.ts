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

/** Strips a trailing " (ABBR)" and normalizes case/whitespace for comparison. */
export function normalizeRoleLabel(label: string): string {
  return label
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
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
