/**
 * Hand-picking: a staffing scheduler adds specific people, from any unit, to a
 * shift's callout without waiting for a tier to reach them.
 *
 * A hand-picked person is contacted as untiered outreach (tier 0), through the
 * same dispatcher, channels and once-only claim as the cascade. It works while
 * the shift is open and not over, also after "Stop outreach" or after the tiers
 * ran out: the scheduler is naming the people themselves. They answer like
 * anyone else, with a bid or a decline; nothing is assigned here.
 *
 * Only facts that make the offer pointless rule someone out: the wrong
 * position, a deactivated account, already contacted, already answered, or the
 * nurse whose sick call this covers. Being unavailable or already at work then
 * is shown to the scheduler, not blocked - they may have just spoken to them.
 */
import { db } from "@/lib/db";
import { dispatchOutreach, loadOutreachShift, NO_TIER } from "@/lib/outreach";
import { positionMatchesRole } from "@/lib/shifts/role-match";
import { bidAcceptance } from "@/lib/shifts/bid-window";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

const HAND_PICKED_ACTION = "CALLOUT_STAFF_ADDED";
export const MAX_HAND_PICKS = 50;

export type HandPickNote = "WORKING" | "UNAVAILABLE" | "AVAILABLE" | null;

export interface HandPickCandidate {
  id: string;
  name: string;
  /** Names of the units they belong to. */
  units: string[];
  /** Whether one of those is the shift's own unit. */
  inUnit: boolean;
  /** What their schedule says about these hours. */
  note: HandPickNote;
}

async function loadPool(shiftId: string, now: Date) {
  const shift = await db.shift.findUnique({
    where: { id: shiftId },
    select: {
      status: true,
      startsAt: true,
      endsAt: true,
      roleNeeded: true,
      departmentId: true,
      coversSickCall: { select: { workerId: true } },
      bids: { select: { workerId: true } },
      declines: { select: { userId: true } },
      outreachAttempts: { select: { userId: true } },
    },
  });
  if (!shift || !bidAcceptance(shift, now).open) return null;

  const done = new Set([
    ...shift.bids.map((b) => b.workerId),
    ...shift.declines.map((d) => d.userId),
    ...shift.outreachAttempts.map((a) => a.userId),
    ...(shift.coversSickCall ? [shift.coversSickCall.workerId] : []),
  ]);
  const during = { startsAt: { lt: shift.endsAt }, endsAt: { gt: shift.startsAt } };
  const staff = await db.user.findMany({
    where: { role: { in: ROSTER_ROLES }, deactivatedAt: null, id: { notIn: Array.from(done) } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      phoneVerifiedAt: true,
      position: true,
      departmentMemberships: { select: { departmentId: true, department: { select: { name: true } } } },
      availabilities: { where: during, select: { status: true, startsAt: true, endsAt: true } },
      assignedShifts: { where: { ...during, status: "ASSIGNED" }, select: { id: true }, take: 1 },
    },
  });
  return { shift, people: staff.filter((u) => positionMatchesRole(u.position, shift.roleNeeded)) };
}

/** Everyone a scheduler can still add to this shift's callout, the shift's own unit first. */
export async function listHandPickCandidates(shiftId: string, now = new Date()): Promise<HandPickCandidate[]> {
  const pool = await loadPool(shiftId, now);
  if (!pool) return [];
  const { shift, people } = pool;
  return people
    .map((u): HandPickCandidate => {
      const covers = u.availabilities.some(
        (a) => a.status === "AVAILABLE" && a.startsAt <= shift.startsAt && a.endsAt >= shift.endsAt
      );
      return {
        id: u.id,
        name: u.name,
        units: u.departmentMemberships.map((m) => m.department.name),
        inUnit: u.departmentMemberships.some((m) => m.departmentId === shift.departmentId),
        note:
          u.assignedShifts.length > 0
            ? "WORKING"
            : u.availabilities.some((a) => a.status === "UNAVAILABLE")
              ? "UNAVAILABLE"
              : covers
                ? "AVAILABLE"
                : null,
      };
    })
    .sort((a, b) => Number(b.inUnit) - Number(a.inUnit));
}

export type HandPickResult = { ok: true; names: string[] } | { ok: false; error: string };

/** Contact the picked people now, and log who added them. */
export async function addStaffToCallout(
  shiftId: string,
  userIds: string[],
  actorId: string,
  now = new Date()
): Promise<HandPickResult> {
  const [pool, outreachShift] = await Promise.all([loadPool(shiftId, now), loadOutreachShift(shiftId)]);
  if (!pool || !outreachShift) return { ok: false, error: "This shift is no longer open, so nobody was contacted." };

  const picked = pool.people.filter((p) => userIds.includes(p.id));
  // Anyone missing was contacted, answered or deactivated since the list loaded.
  if (picked.length === 0) {
    return { ok: false, error: "They have already been contacted or have answered, so no new message was sent." };
  }

  // Claimed one by one: a shift awarded or cancelled meanwhile stops the rest.
  await dispatchOutreach(outreachShift, picked, { tier: NO_TIER });
  const contacted = await db.outreachAttempt.findMany({
    where: { shiftId, tier: NO_TIER, userId: { in: picked.map((p) => p.id) } },
    distinct: ["userId"],
    select: { userId: true },
  });
  const reached = new Set(contacted.map((c) => c.userId));
  const names = picked.filter((p) => reached.has(p.id)).map((p) => p.name);
  if (names.length === 0) return { ok: false, error: "This shift just closed, so nobody was contacted." };

  await db.shiftActivity.create({
    data: { shiftId, actorId, action: HAND_PICKED_ACTION, details: `Added to the callout by hand: ${names.join(", ")}.` },
  });
  return { ok: true, names };
}
