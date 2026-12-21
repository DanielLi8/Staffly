/**
 * The one vocabulary for a shift's required role (`Shift.roleNeeded`).
 *
 * A role is stored and shown by its plain name ("Registered Nurse"), the same
 * words `User.position` uses. The shift form once offered "Registered Nurse
 * (RN)" while seeded shifts and positions said "Registered Nurse", so the same
 * role read two ways across the app (QA). `canonicalRoleLabel` folds any
 * legacy "(RN)"-style suffix away on write; the
 * `20261220230503_plain_role_labels` migration did the same to existing rows.
 * Abbreviations live here for the places that need one (a full SMS), never in
 * the stored label.
 */

/** The roles the shift form offers, by plain name. */
export const SHIFT_ROLES = [
  "Registered Nurse",
  "Certified Nursing Assistant",
  "Registered Practical Nurse",
  "Emergency MD",
  "Trauma Surgeon",
  "Respiratory Therapist",
] as const;

const ABBREVIATIONS: Record<string, string> = {
  "registered nurse": "RN",
  "registered practical nurse": "RPN",
  "certified nursing assistant": "CNA",
  "personal support worker": "PSW",
};

/** A trailing short parenthetical abbreviation, e.g. the " (RN)" in "Registered Nurse (RN)". */
const ABBREVIATION_SUFFIX = /\s*\(([A-Za-z]{1,8})\)\s*$/;

/** "Registered Nurse (RN)" -> "Registered Nurse"; anything else is just trimmed. */
export function canonicalRoleLabel(label: string): string {
  return label.replace(ABBREVIATION_SUFFIX, "").trim().replace(/\s+/g, " ");
}

/** "Registered Nurse" (or a legacy "Registered Nurse (RN)") -> "RN"; null when none is known. */
export function roleAbbreviation(label: string): string | null {
  const suffix = label.match(ABBREVIATION_SUFFIX);
  if (suffix) return suffix[1];
  return ABBREVIATIONS[canonicalRoleLabel(label).toLowerCase()] ?? null;
}
