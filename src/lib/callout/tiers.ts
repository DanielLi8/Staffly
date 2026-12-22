/**
 * Tier targeting for the escalation cascade.
 *
 * PURE: no DB, no session, no clock. Callers load the candidate pool once and
 * hand it in; this module decides only *who belongs in which tier and in what
 * order*. That makes the widening policy - the interesting part - unit-testable
 * without a database.
 *
 * A shift is offered to everyone it would be straight time for before anyone
 * it would be overtime for, starting with the unit's own staff who entered
 * availability for it (Wei, 2026-12-22):
 *   Tier 1 - department staff with declared AVAILABLE time covering the whole
 *            shift, straight time.
 *   Tier 2 - everyone else at straight time: other departments, and department
 *            staff who haven't declared that time available.
 *   Tier 3 - overtime, in any department, whatever they declared.
 *
 * Each tier is ordered most-senior-first by {@link rankBySeniority}.
 */
import type { AvailabilityStatus } from "@prisma/client";
import { availabilityCovers } from "@/lib/availability/conflicts";
import { rankBySeniority } from "@/lib/seniority";
import type { PayType } from "@/lib/schedule-rules/types";

export const TIERS = [1, 2, 3] as const;
export type Tier = (typeof TIERS)[number];

/** The last tier the cascade can reach; past this the campaign is EXHAUSTED. */
export const MAX_TIER: Tier = 3;

/** Who a tier offers the shift to, for activity lines and the fill dashboard. */
export const TIER_SUMMARY: Record<Tier, string> = {
  1: "available in this unit, straight time",
  2: "everyone else, straight time",
  3: "overtime, all units",
};

export interface CandidateAvailability {
  startsAt: Date;
  endsAt: Date;
  status: AvailabilityStatus;
}

/** The shape of a staff member this module needs. Deliberately not a Prisma type. */
export interface TierCandidate {
  id: string;
  seniorityHours: number | null;
  seniorityRank: number | null;
  hireDate: Date | null;
  /** Ids of every department this person is a member of. */
  departmentIds: string[];
  /** What this shift would be for them (`classifyPayType`). */
  payType: PayType;
  /** Only the availability records that could touch the shift window. */
  availabilities: CandidateAvailability[];
}

export interface TierTargetingShift {
  departmentId: string;
  startsAt: Date;
  endsAt: Date;
}

/** Half-open overlap: windows that merely touch end-to-start do not overlap. */
export function windowsOverlap(
  a: { startsAt: Date; endsAt: Date },
  b: { startsAt: Date; endsAt: Date }
): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

function overlapping(
  candidate: TierCandidate,
  shift: TierTargetingShift
): CandidateAvailability[] {
  return candidate.availabilities.filter((a) => windowsOverlap(a, shift));
}

/**
 * Which tier a single candidate belongs to, or null when they are not called at
 * all.
 *
 * An explicit UNAVAILABLE overlapping the shift removes someone from the whole
 * cascade: they have already said no, and re-calling them is exactly the noise
 * a tiered callout exists to avoid. TENTATIVE is not a refusal.
 */
export function tierFor(candidate: TierCandidate, shift: TierTargetingShift): Tier | null {
  const windows = overlapping(candidate, shift);
  if (windows.some((w) => w.status === "UNAVAILABLE")) return null;

  if (candidate.payType === "OVERTIME") return 3;
  if (!candidate.departmentIds.includes(shift.departmentId)) return 2;
  return availabilityCovers(
    windows.filter((w) => w.status === "AVAILABLE"),
    shift
  )
    ? 1
    : 2;
}

export type TierRoster<T extends TierCandidate = TierCandidate> = Record<Tier, T[]>;

/**
 * Bucket every candidate into its tier, each bucket ordered most-senior-first.
 * Candidates excluded by an explicit UNAVAILABLE appear in no bucket.
 *
 * Generic over the candidate type so callers can carry extra fields through
 * (the cascade passes staff that are also outreach recipients) without losing
 * them to a widening cast.
 */
export function buildTierRoster<T extends TierCandidate>(
  shift: TierTargetingShift,
  candidates: T[]
): TierRoster<T> {
  const roster: TierRoster<T> = { 1: [], 2: [], 3: [] };
  for (const candidate of candidates) {
    const tier = tierFor(candidate, shift);
    if (tier !== null) roster[tier].push(candidate);
  }
  for (const tier of TIERS) {
    roster[tier] = rankBySeniority(roster[tier]);
  }
  return roster;
}

/** The seniority-ordered candidate list for one tier. */
export function candidatesForTier<T extends TierCandidate>(
  shift: TierTargetingShift,
  candidates: T[],
  tier: Tier
): T[] {
  return buildTierRoster(shift, candidates)[tier];
}

/** The next tier to widen into, or null when the cascade has run out of tiers. */
export function nextTier(current: number): Tier | null {
  const next = current + 1;
  return (TIERS as readonly number[]).includes(next) ? (next as Tier) : null;
}

/**
 * Per tier: how many people it holds and how many outreach has reached. The
 * roster is rebuilt from current schedules while attempts are history, so
 * someone contacted in a tier may by now belong to another. They count only in
 * the tier that reached them: nobody is contacted twice about one shift.
 */
export function tierReach(
  roster: TierRoster,
  attempts: readonly { tier: number; userId: string }[]
): Record<Tier, { candidateCount: number; reachedCount: number }> {
  const contacted = new Set(attempts.map((a) => a.userId));
  const result = {} as Record<Tier, { candidateCount: number; reachedCount: number }>;
  for (const tier of TIERS) {
    const reached = new Set(attempts.filter((a) => a.tier === tier).map((a) => a.userId));
    const pool = new Set(roster[tier].map((c) => c.id).filter((id) => !contacted.has(id)));
    reached.forEach((id) => pool.add(id));
    result[tier] = { candidateCount: pool.size, reachedCount: reached.size };
  }
  return result;
}
