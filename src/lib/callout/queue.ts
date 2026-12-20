import type { CampaignStatus } from "@prisma/client";
import { MAX_TIER } from "./tiers";
import { tierEnteredAt, windowMinutesForTier } from "./campaign";

/** The campaign fields the admin home's open-shift queue reads. */
export interface QueueCampaign {
  status: CampaignStatus;
  currentTier: number;
  tier1DispatchAt: Date | null;
  tier1EnteredAt: Date | null;
  tier2EnteredAt: Date | null;
  tier3EnteredAt: Date | null;
  tier1WindowMinutes: number;
  tier2WindowMinutes: number;
  tier3WindowMinutes: number;
}

export type CascadeState = "none" | "scheduled" | "running" | "held" | "stopped" | "exhausted" | "filled";

export interface CascadeSummary {
  state: CascadeState;
  /** Short status, e.g. "Tier 2 of 3". */
  label: string;
  /**
   * When the next thing happens, as an instant rather than a countdown, so a
   * server-rendered row stays true without re-rendering: the end of the current
   * tier's window, or when the first texts go out.
   */
  until: Date | null;
}

const MINUTE_MS = 60_000;

/**
 * One line of callout state for a queue row. Outreach state only: bidding stays
 * open whatever the cascade does, so nothing here says the shift is closed.
 */
export function cascadeSummary(campaign: QueueCampaign | null, now: Date): CascadeSummary {
  if (!campaign) return { state: "none", label: "No callout", until: null };
  switch (campaign.status) {
    case "PAUSED":
      return { state: "held", label: "Callout on hold", until: null };
    case "CANCELLED":
      return { state: "stopped", label: "Outreach stopped", until: null };
    case "EXHAUSTED":
      return { state: "exhausted", label: "All tiers reached", until: null };
    case "FILLED":
      return { state: "filled", label: "Filled", until: null };
    case "RUNNING":
      break;
  }

  if (campaign.tier1DispatchAt && campaign.tier1DispatchAt > now) {
    return { state: "scheduled", label: "First texts pending", until: campaign.tier1DispatchAt };
  }

  const tier = Math.min(Math.max(campaign.currentTier, 1), MAX_TIER);
  const entered = tierEnteredAt(campaign, tier);
  const until = entered ? new Date(entered.getTime() + windowMinutesForTier(campaign, tier) * MINUTE_MS) : null;
  return { state: "running", label: `Tier ${tier} of ${MAX_TIER}`, until };
}

/** How far off a shift's start is, in the largest whole unit: "in 9h", "in 1 day", "started 40m ago". */
export function startsIn(startsAt: Date, now: Date): string {
  const minutes = Math.round((startsAt.getTime() - now.getTime()) / MINUTE_MS);
  const abs = Math.abs(minutes);
  const days = Math.floor(abs / (24 * 60));
  const span = abs < 60 ? `${abs}m` : abs < 24 * 60 ? `${Math.floor(abs / 60)}h` : `${days} day${days === 1 ? "" : "s"}`;
  return minutes >= 0 ? `in ${span}` : `started ${span} ago`;
}
