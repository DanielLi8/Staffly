import type { Prisma, Role } from "@prisma/client";
import { biddableShiftWhere } from "@/lib/shifts/bid-window";

/**
 * The authorization layer. Pure and dependency-free (no DB, no session) so it
 * can be unit-tested in isolation and reused anywhere an {@link Actor} is known.
 *
 * The access boundary is enforced here, at the data layer, via
 * {@link shiftReadScope} + {@link shiftListWhere} - not in the UI.
 */

/** A sentinel department id that matches no real row, used to fail closed. */
const NONE = "__none__";

/** The minimal, typed identity used for every authorization decision. */
export interface Actor {
  id: string;
  role: Role;
}

/** Thrown by {@link requireRole} when an actor lacks an allowed role. */
export class AuthorizationError extends Error {
  constructor(message = "FORBIDDEN") {
    super(message);
    this.name = "AuthorizationError";
  }
}

/**
 * Assert that `actor` holds one of `roles`. Throws {@link AuthorizationError}
 * otherwise. Returns the actor so it can be used inline.
 */
export function requireRole(actor: Actor, ...roles: Role[]): Actor {
  if (!roles.includes(actor.role)) {
    throw new AuthorizationError("FORBIDDEN");
  }
  return actor;
}

/**
 * The set of shifts an actor is allowed to READ, expressed as a Prisma filter.
 *
 * - ADMIN: every shift (the merged scheduler + admin role).
 * - STAFF: shifts they can act on - open ones, ones they bid on, or ones
 *   assigned to them.
 * - MANAGER: every shift in the units they manage.
 * - UNIT_CLERK: none. They read a unit's schedule through
 *   {@link canViewLocationSchedule}, never a shift, its bids or its callout.
 */
export function shiftReadScope(actor: Actor): Prisma.ShiftWhereInput {
  switch (actor.role) {
    case "ADMIN":
      return {};
    case "STAFF":
      return {
        OR: [
          { status: "OPEN" },
          { assignedWorkerId: actor.id },
          { bids: { some: { workerId: actor.id } } },
        ],
      };
    case "MANAGER":
      return { department: managedDepartmentWhere(actor) };
    default:
      // Fail closed for any unexpected role.
      return { id: NONE };
  }
}

/** The roles that work in the `/admin` area. What a MANAGER may do there is narrower. */
export const SHIFT_MANAGER_ROLES = ["ADMIN", "MANAGER"] as const satisfies readonly Role[];

export function canManageShifts(role: Role | undefined): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * The units whose shifts an actor may add, edit, remove, and approve swaps
 * for: every unit for an ADMIN, the units a MANAGER is a member of, none for
 * anyone else. One relation filter, so no lookup has to happen first.
 */
export function managedDepartmentWhere(actor: Actor): Prisma.DepartmentWhereInput {
  switch (actor.role) {
    case "ADMIN":
      return {};
    case "MANAGER":
      return { memberships: { some: { userId: actor.id } } };
    default:
      return { id: NONE };
  }
}

/**
 * The units whose unpublished draft schedule an actor may open: the ones they
 * manage, plus a unit clerk's own units (view only). Never STAFF - a nurse sees
 * a schedule once it is published.
 */
export function draftViewerDepartmentWhere(actor: Actor): Prisma.DepartmentWhereInput {
  if (actor.role === "UNIT_CLERK") return { memberships: { some: { userId: actor.id } } };
  return managedDepartmentWhere(actor);
}

/**
 * The swap and giveaway requests an actor may see and decide: those giving up
 * a shift in a unit they manage. (Both shifts of a swap are in the same unit;
 * see `listUnitSwapCandidates`.)
 */
export function managedSwapWhere(actor: Actor): Prisma.ShiftSwapRequestWhereInput {
  return { giveShift: { department: managedDepartmentWhere(actor) } };
}

/**
 * The canonical enforcement pattern for every schedule / shift-list query.
 *
 * The read scope is AND-ed into the query UNCONDITIONALLY, so a caller-supplied
 * filter can only ever narrow the result set, never widen it.
 */
export function shiftListWhere(
  actor: Actor,
  callerFilter: Prisma.ShiftWhereInput = {}
): Prisma.ShiftWhereInput {
  return { AND: [shiftReadScope(actor), callerFilter] };
}

/**
 * Shifts a worker can bid on right now: their read scope narrowed by the bid
 * window (see `bidAcceptance` in `src/lib/shifts/bid-window.ts`), minus a cover
 * callout for their own sick call (`submitBid` refuses that bid too).
 */
export function workerAvailableShiftWhere(actor: Actor, now = new Date()): Prisma.ShiftWhereInput {
  return shiftListWhere(actor, {
    ...biddableShiftWhere(now),
    NOT: { coversSickCall: { is: { workerId: actor.id } } },
  });
}

/**
 * Whether `actor` may view the Location Schedule for `departmentId`. Unlike
 * shiftReadScope, any other actor's allowed department set isn't derivable from
 * the Actor alone - it requires a DepartmentMembership lookup (see
 * `src/lib/callout/campaign.ts:138,154` for the same resolution pattern used
 * elsewhere). That lookup is a DB read, so it happens once at the page/loader
 * level and is passed in here - this function stays pure and unit-testable,
 * matching every other function in this module.
 */
export function canViewLocationSchedule(
  actor: Actor,
  departmentId: string,
  staffMemberDepartmentIds: string[] = []
): boolean {
  switch (actor.role) {
    case "ADMIN":
      return true;
    case "STAFF":
    case "MANAGER":
    case "UNIT_CLERK":
      return staffMemberDepartmentIds.includes(departmentId);
    default:
      return false;
  }
}

/**
 * The shift filter for an ALREADY-AUTHORIZED Location Schedule read.
 * Deliberately not layered on shiftReadScope/shiftListWhere - that boundary
 * is scoped for bidding and would either hide colleagues' assigned shifts
 * from STAFF (breaking the feature) or have to be widened in place (silently
 * loosening STAFF's read scope on every other shift-list query that reuses
 * it). Callers MUST call {@link canViewLocationSchedule} first and fail
 * closed (404) if it returns false - this function only narrows by
 * department + date range and assumes authorization already happened, the
 * same division of labor shiftReadScope/shiftListWhere already use (a
 * boolean/scope check, then an unconditional AND-in of it).
 */
export function locationScheduleShiftWhere(
  departmentId: string,
  range: { gte: Date; lt: Date }
): Prisma.ShiftWhereInput {
  return { departmentId, startsAt: range, assignedWorkerId: { not: null }, status: { not: "CANCELLED" } };
}

/**
 * The posted-but-unfilled shifts for an ALREADY-AUTHORIZED Location Schedule
 * read (call {@link canViewLocationSchedule} first, as above), shown as the
 * grid's visible gaps. Every actor allowed to see a department's schedule can
 * already read its OPEN shifts (STAFF's `shiftReadScope` includes every OPEN
 * shift), so this widens nothing.
 */
export function locationScheduleOpenShiftWhere(
  departmentId: string,
  range: { gte: Date; lt: Date }
): Prisma.ShiftWhereInput {
  return { departmentId, startsAt: range, status: "OPEN", assignedWorkerId: null };
}
