import { normalizeRoleLabel } from "@/lib/shifts/role-match";

/**
 * The canonical positions (captain decision 2026-10-15; the two aide
 * positions became one Healthcare Aide, Wei 2026-12-22). The ONE list
 * both sides of position matching pick from: an admin sets `User.position` to a
 * `label` on the Staff page, and the shift form posts the same `label` as
 * `Shift.roleNeeded` (`SHIFT_ROLES` in `src/lib/shifts/roles.ts`). The code
 * ("RN") is for display and SMS shrinking only, never part of a stored
 * value. Add a position here, never as a free-text value somewhere else.
 */
export const POSITIONS = [
  { code: "RN", label: "Registered Nurse" },
  { code: "RPN", label: "Registered Practical Nurse" },
  { code: "HCA", label: "Healthcare Aide" },
  { code: "RT", label: "Respiratory Therapist" },
  { code: "MD", label: "Physician" },
  { code: "UC", label: "Unit Clerk" },
] as const;

export type Position = (typeof POSITIONS)[number];
export type PositionLabel = Position["label"];

/**
 * The position of every UNIT_CLERK account, and of nobody else: the access role
 * and the position always go together, so a STAFF account can't pick it.
 */
export const CLERK_POSITION: PositionLabel = "Unit Clerk";

/** The plain names: every value `User.position` and `Shift.roleNeeded` may hold. */
export const POSITION_LABELS: readonly string[] = POSITIONS.map((p) => p.label);

/** Whether `value` is exactly one of the canonical `User.position` labels. */
export function isCanonicalPosition(value: string | null | undefined): value is PositionLabel {
  return value != null && POSITION_LABELS.includes(value);
}

/**
 * The canonical position a free-text value means, if any - "registered nurse",
 * "Registered Nurse (RN)" and "RN" all resolve to RN. Used to show a short
 * code for whatever is stored, including legacy seed values.
 */
export function findPosition(value: string | null | undefined): Position | null {
  if (!value) return null;
  const normalized = normalizeRoleLabel(value);
  return (
    POSITIONS.find(
      (p) => normalizeRoleLabel(p.label) === normalized || p.code.toLowerCase() === normalized
    ) ?? null
  );
}
