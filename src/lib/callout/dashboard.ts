/**
 * View model for the live fill dashboard. Server-only: it reads, joins, and
 * ranks, but holds no policy of its own - tiering, seniority, and the overtime
 * rule all come from the pure modules so the dashboard cannot drift from what
 * the cascade actually does.
 */
import type {
  BidStatus,
  BidDurationScope,
  Channel,
  DeliveryStatus,
  OutreachResponse,
  PayType,
  CampaignStatus,
  ShiftStatus,
} from "@prisma/client";
import { db } from "@/lib/db";
import { rankByOfferOrder } from "@/lib/seniority";
import { isChannelShown } from "@/lib/outreach";
import { buildTierRoster, tierReach, TIERS, type Tier } from "./tiers";
import { loadTierCandidates, tierEnteredAt, windowMinutesForTier } from "./campaign";
import { bidAcceptance, type BidAcceptance } from "@/lib/shifts/bid-window";
import type { WorkloadCheck } from "@/lib/schedule-rules";
import { checkWorkloads, type WorkloadShift } from "@/lib/shifts/workload";

export interface ChannelAttempt {
  channel: Channel;
  status: DeliveryStatus;
  response: OutreachResponse | null;
  respondedAt: Date | null;
}

export interface StaffDecline {
  /** Channel the "no" came in on (SMS, VOICE or IN_APP). */
  via: Channel;
  /** Null only for a legacy channel-level decline with no response time. */
  at: Date | null;
}

export interface ReachedStaff {
  userId: string;
  name: string;
  /**
   * The widest tier this person was reached in (they only ever belong to one);
   * 0 for someone who declined in the app without being contacted.
   */
  tier: number;
  /** Empty for someone who declined in the app without being contacted. */
  channels: ChannelAttempt[];
  /** Their bid on this shift, if any. */
  bidStatus: BidStatus | null;
  /** Their decline, from any channel (see recordDecline); null if none. */
  decline: StaffDecline | null;
}

export interface DashboardBidder {
  bidId: string;
  workerId: string;
  name: string;
  position: string | null;
  department: string | null;
  note: string | null;
  durationScope: BidDurationScope;
  status: BidStatus;
  createdAt: Date;
  /** 1-based place in the offer order: straight time by seniority, then overtime by seniority. */
  offerPosition: number;
  /** When they agreed to work this shift at straight time; null if they didn't. */
  straightTimeAgreedAt: Date | null;
  /** How the shift is paid, once awarded to them. */
  awardedPayType: PayType | null;
  /** Rest and hours if this bidder is awarded the shift (`checkWorkloads`). */
  workload: WorkloadCheck;
}

export interface TierSummary {
  tier: Tier;
  /** How many people the tier targets in total. */
  candidateCount: number;
  /** How many of them outreach has actually recorded an attempt for. */
  reachedCount: number;
  enteredAt: Date | null;
  windowMinutes: number;
}

export interface FillDashboard {
  campaign: {
    status: CampaignStatus;
    currentTier: number;
    startedAt: Date;
    currentTierEnteredAt: Date | null;
    currentWindowMinutes: number;
    /**
     * Set while the opening outreach is still held back after posting. Non-null
     * means nobody has been contacted yet and the shift can still be pulled
     * without anyone hearing about it.
     */
    openingDispatchAt: Date | null;
    filledAt: Date | null;
    endedAt: Date | null;
    pastStartReminderAt: Date | null;
    /** Who pressed "Stop outreach" and when; null unless a scheduler stopped it. */
    stoppedBy: { name: string; at: Date } | null;
  } | null;
  shift: { id: string; status: ShiftStatus; startsAt: Date; endsAt: Date };
  /**
   * Whether the shift takes bids right now. Independent of the campaign: bidding
   * outlives a stopped or exhausted callout (see `bidAcceptance`).
   */
  bidding: BidAcceptance;
  /** Positions still to fill. This model books one worker per shift. */
  remainingGap: number;
  /** Minutes from campaign start to now (or to fill, once filled). */
  elapsedMinutes: number;
  /** Minutes from campaign start to fill; null while unfilled. */
  timeToFillMinutes: number | null;
  tiers: TierSummary[];
  /** Everyone contacted, plus anyone who declined without being contacted. */
  reached: ReachedStaff[];
  /** How many people outreach actually contacted (rows with a channel). */
  reachedCount: number;
  bidders: DashboardBidder[];
}

const MINUTE_MS = 60_000;

function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / MINUTE_MS));
}

/**
 * Assemble everything the scheduler's fill dashboard shows for one shift.
 * Returns null when the shift does not exist.
 */
export async function loadFillDashboard(
  shiftId: string,
  now: Date = new Date()
): Promise<FillDashboard | null> {
  const shift = await db.shift.findUnique({
    where: { id: shiftId },
    select: {
      id: true,
      status: true,
      startsAt: true,
      endsAt: true,
      departmentId: true,
      roleNeeded: true,
      hospitalId: true,
      campaign: true,
      coversSickCall: { select: { workerId: true } },
      coversHoursOf: { select: { assignedWorkerId: true } },
      bids: {
        include: {
          worker: {
            select: {
              id: true,
              name: true,
              position: true,
              department: true,
              seniorityHours: true,
              seniorityRank: true,
              hireDate: true,
            },
          },
        },
      },
      outreachAttempts: {
        orderBy: { createdAt: "asc" },
        include: { user: { select: { id: true, name: true } } },
      },
      declines: {
        select: { userId: true, source: true, updatedAt: true, user: { select: { name: true } } },
      },
      activities: {
        where: { action: "CALLOUT_STOPPED" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true, actor: { select: { name: true } } },
      },
    },
  });
  if (!shift) return null;

  const campaign = shift.campaign;

  // Disabled channels stay out of the view model entirely, so historical email
  // and voice attempts do not surface in the UI while the channel is off.
  const outreachAttempts = shift.outreachAttempts.filter((a) => isChannelShown(a.channel));

  /* --- tier rosters, so the dashboard can show reach vs. remaining pool ---- */
  // The worker whose sick call or dropped hours this shift covers is never contacted (see
  // loadTierRecipients), so they aren't counted as left to reach either.
  const coveredWorkerIds = [shift.coversSickCall?.workerId, shift.coversHoursOf?.assignedWorkerId];
  const candidates = (await loadTierCandidates(shift)).filter((c) => !coveredWorkerIds.includes(c.id));
  const roster = buildTierRoster(shift, candidates);

  const attemptsByUser = new Map<string, ChannelAttempt[]>();
  const tierByUser = new Map<string, number>();
  for (const attempt of outreachAttempts) {
    const list = attemptsByUser.get(attempt.userId) ?? [];
    list.push({
      channel: attempt.channel,
      status: attempt.status,
      response: attempt.response,
      respondedAt: attempt.respondedAt,
    });
    attemptsByUser.set(attempt.userId, list);
    tierByUser.set(attempt.userId, Math.max(tierByUser.get(attempt.userId) ?? 0, attempt.tier));
  }

  const bidByWorker = new Map(shift.bids.map((b) => [b.workerId, b]));
  const nameByUser = new Map(outreachAttempts.map((a) => [a.userId, a.user.name]));
  const declineByUser = new Map(
    shift.declines.map((d) => [d.userId, { via: d.source, at: d.updatedAt }])
  );
  for (const d of shift.declines) {
    nameByUser.set(d.userId, d.user.name);
    if (!attemptsByUser.has(d.userId)) attemptsByUser.set(d.userId, []);
  }

  const reached: ReachedStaff[] = Array.from(attemptsByUser.entries())
    .map(([userId, channels]): ReachedStaff => ({
      userId,
      name: nameByUser.get(userId) ?? "Unknown",
      tier: tierByUser.get(userId) ?? 0,
      channels,
      bidStatus: bidByWorker.get(userId)?.status ?? null,
      decline: declineByUser.get(userId) ?? legacyChannelDecline(channels),
    }))
    // Contacted people in tier order first, then app-only declines (tier 0).
    .sort((a, b) => (a.tier || Infinity) - (b.tier || Infinity) || a.name.localeCompare(b.name));

  const reach = tierReach(roster, outreachAttempts);
  const tiers: TierSummary[] = TIERS.map((tier) => ({
    tier,
    ...reach[tier],
    enteredAt: campaign ? tierEnteredAt(campaign, tier) : null,
    windowMinutes: campaign ? windowMinutesForTier(campaign, tier) : 0,
  }));

  /* --- bidders: offer order + rest and hours ------------------------- */
  const bidders = await buildBidderRows(shift, now);

  const startedAt = campaign?.startedAt ?? null;
  const filledAt = campaign?.filledAt ?? null;

  return {
    campaign: campaign
      ? {
          status: campaign.status,
          currentTier: campaign.currentTier,
          startedAt: campaign.startedAt,
          currentTierEnteredAt: tierEnteredAt(campaign, campaign.currentTier),
          currentWindowMinutes: windowMinutesForTier(campaign, campaign.currentTier),
          openingDispatchAt: campaign.tier1DispatchAt,
          filledAt: campaign.filledAt,
          endedAt: campaign.endedAt,
          pastStartReminderAt: campaign.pastStartReminderAt,
          stoppedBy: shift.activities[0]
            ? { name: shift.activities[0].actor.name, at: shift.activities[0].createdAt }
            : null,
        }
      : null,
    shift: {
      id: shift.id,
      status: shift.status,
      startsAt: shift.startsAt,
      endsAt: shift.endsAt,
    },
    bidding: bidAcceptance(shift, now),
    remainingGap: shift.status === "OPEN" ? 1 : 0,
    elapsedMinutes: startedAt ? minutesBetween(startedAt, filledAt ?? now) : 0,
    timeToFillMinutes: startedAt && filledAt ? minutesBetween(startedAt, filledAt) : null,
    tiers,
    reached,
    reachedCount: reached.filter((r) => r.channels.length > 0).length,
    bidders,
  };
}

/**
 * A decline recorded only on an outreach attempt - an IVR "2" from before the
 * single decline path wrote `ShiftDecline` rows.
 */
function legacyChannelDecline(channels: ChannelAttempt[]): StaffDecline | null {
  const declined = channels.find((c) => c.response === "DECLINED");
  return declined ? { via: declined.channel, at: declined.respondedAt } : null;
}

/**
 * Rank the bidders in offer order (straight time by seniority, then overtime
 * by seniority) and run the
 * rest-and-hours check (`checkWorkloads`) for each: pay-period hours if
 * awarded, straight time vs overtime, and any short-turnaround or overtime
 * warning the award would raise - the same check `assignWorker` re-runs.
 */
async function buildBidderRows(
  shift: WorkloadShift & {
    bids: {
      id: string;
      workerId: string;
      note: string | null;
      durationScope: BidDurationScope;
      status: BidStatus;
      createdAt: Date;
      straightTimeAgreedAt: Date | null;
      awardedPayType: PayType | null;
      worker: {
        id: string;
        name: string;
        position: string | null;
        department: string | null;
        seniorityHours: number | null;
        seniorityRank: number | null;
        hireDate: Date | null;
      };
    }[];
  },
  now: Date
): Promise<DashboardBidder[]> {
  if (shift.bids.length === 0) return [];

  const workloads = await checkWorkloads(
    db,
    shift,
    shift.bids.map((b) => ({ userId: b.workerId, position: b.worker.position })),
    "AWARD",
    now
  );

  // The awarding order, so it is the order the dashboard shows.
  const ranked = rankByOfferOrder(
    shift.bids.map((b) => ({ ...b.worker, payType: workloads.get(b.workerId)!.payType.payType }))
  );
  const orderByWorker = new Map(ranked.map((w, i) => [w.id, i]));

  return [...shift.bids]
    .sort(
      (a, b) =>
        (orderByWorker.get(a.workerId) ?? 0) - (orderByWorker.get(b.workerId) ?? 0)
    )
    .map((bid, index) => ({
      bidId: bid.id,
      workerId: bid.workerId,
      name: bid.worker.name,
      position: bid.worker.position,
      department: bid.worker.department,
      note: bid.note,
      durationScope: bid.durationScope,
      status: bid.status,
      createdAt: bid.createdAt,
      offerPosition: index + 1,
      straightTimeAgreedAt: bid.straightTimeAgreedAt,
      awardedPayType: bid.awardedPayType,
      workload: workloads.get(bid.workerId)!,
    }));
}


