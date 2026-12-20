import { describe, it, expect } from "vitest";
import { cascadeSummary, startsIn, type QueueCampaign } from "@/lib/callout/queue";

const NOW = new Date("2026-12-19T15:00:00Z");
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);

function campaign(overrides: Partial<QueueCampaign> = {}): QueueCampaign {
  return {
    status: "RUNNING",
    currentTier: 1,
    tier1DispatchAt: null,
    tier1EnteredAt: min(-5),
    tier2EnteredAt: null,
    tier3EnteredAt: null,
    tier1WindowMinutes: 15,
    tier2WindowMinutes: 20,
    tier3WindowMinutes: 30,
    ...overrides,
  };
}

describe("cascadeSummary", () => {
  it("says there is no callout when the shift has none", () => {
    expect(cascadeSummary(null, NOW)).toEqual({ state: "none", label: "No callout", until: null });
  });

  it("gives the running tier and when its window ends", () => {
    expect(cascadeSummary(campaign({ currentTier: 2, tier2EnteredAt: min(-8) }), NOW)).toEqual({
      state: "running",
      label: "Tier 2 of 3",
      until: min(12),
    });
  });

  it("reports pending first texts while the posting delay runs", () => {
    expect(cascadeSummary(campaign({ tier1DispatchAt: min(1), tier1EnteredAt: null }), NOW)).toEqual({
      state: "scheduled",
      label: "First texts pending",
      until: min(1),
    });
  });

  it.each([
    ["PAUSED", "held", "Callout on hold"],
    ["CANCELLED", "stopped", "Outreach stopped"],
    ["EXHAUSTED", "exhausted", "All tiers reached"],
    ["FILLED", "filled", "Filled"],
  ] as const)("names a %s campaign without a deadline", (status, state, label) => {
    expect(cascadeSummary(campaign({ status }), NOW)).toEqual({ state, label, until: null });
  });
});

describe("startsIn", () => {
  it.each([
    [min(40), "in 40m"],
    [min(9 * 60 + 20), "in 9h"],
    [min(33 * 60), "in 1 day"],
    [min(3 * 24 * 60), "in 3 days"],
    [min(-90), "started 1h ago"],
  ])("%s reads %s", (at, label) => {
    expect(startsIn(at, NOW)).toBe(label);
  });
});
