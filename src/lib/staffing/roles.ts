import type { StaffingRole } from "@prisma/client";
import {
  STAFFING_ROLES as COUNTING_ROLES,
  type StaffingRole as CountingRole,
} from "@/lib/roles/staffing-role";

// The Prisma enum and the counting roles `staffingRoleOf` maps positions onto
// are the same set; fail the typecheck if either side gains a value.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const rolesMatch: Same<StaffingRole, CountingRole> = true;
void rolesMatch;

/**
 * The roles a staffing target counts (captain decision role-set-and-lead):
 * RN, RPN and healthcare aide (stored as PSW). A Lead RN is an RN with the Team Lead tag, never a fourth
 * count. Order is the display order everywhere (editor, coverage report).
 */
export const STAFFING_ROLES: readonly StaffingRole[] = COUNTING_ROLES;

export const STAFFING_ROLE_LABEL: Record<StaffingRole, string> = {
  RN: "RN",
  RPN: "RPN",
  PSW: "HCA",
};

/** Long form for headings and screen readers. */
export const STAFFING_ROLE_NAME: Record<StaffingRole, string> = {
  RN: "Registered Nurse",
  RPN: "Registered Practical Nurse",
  PSW: "Healthcare Aide",
};

export function isStaffingRole(value: unknown): value is StaffingRole {
  return typeof value === "string" && (STAFFING_ROLES as readonly string[]).includes(value);
}
