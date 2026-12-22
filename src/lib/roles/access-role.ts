import type { Role } from "@prisma/client";

/**
 * What an account may do (`User.role`), in the words people see. Separate from
 * a `position`: every nurse and aide is STAFF. PURE.
 */
export const ACCESS_ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Staffing scheduler",
  MANAGER: "Manager",
  UNIT_CLERK: "Unit clerk",
  STAFF: "Nurse or aide",
};

/**
 * The accounts that work shifts: they appear on rosters, get callouts, bid, set
 * availability and swap. Read this rather than comparing with "STAFF". A unit
 * clerk is one of them, and also gets to read their units' draft schedules.
 */
export const ROSTER_ROLES: Role[] = ["STAFF", "UNIT_CLERK"];

export function isRosterRole(role: Role | undefined): boolean {
  return role !== undefined && ROSTER_ROLES.includes(role);
}

/** The accounts the Staff page adds and edits. Schedulers (ADMIN) are not managed there. */
export const STAFF_PAGE_ROLES = ["STAFF", "MANAGER", "UNIT_CLERK"] as const;
export type StaffPageRole = (typeof STAFF_PAGE_ROLES)[number];

export const STAFF_PAGE_ROLE_HINT: Record<StaffPageRole, string> = {
  STAFF: "Sees their own and their unit's schedule, answers callouts, and asks for swaps and giveaways.",
  MANAGER: "Adds, changes and removes shifts, and approves swaps and giveaways, in the units below.",
  UNIT_CLERK: "Works clerk shifts and swaps them with other clerks. Also views the draft schedule of the units below.",
};

export function isStaffPageRole(role: Role | undefined): role is StaffPageRole {
  return role !== undefined && (STAFF_PAGE_ROLES as readonly Role[]).includes(role);
}

/** The sign-in page's two portals. */
export type SignInPortal = "STAFF" | "ADMIN";

/**
 * Which portal an account may sign in through. A unit clerk fits neither name
 * well, so both let them in; where they land follows their role either way.
 */
export function portalAccepts(portal: string, role: Role): boolean {
  if (role === "UNIT_CLERK") return portal === "STAFF" || portal === "ADMIN";
  return portal === (role === "STAFF" ? "STAFF" : "ADMIN");
}
