import { describe, it, expect } from "vitest";
import {
  buildTierRoster,
  candidatesForTier,
  nextTier,
  tierFor,
  tierReach,
  windowsOverlap,
  type TierCandidate,
} from "@/lib/callout/tiers";

/**
 * Tier targeting is the heart of the cascade: who gets called, when, in what
 * order. It is pure, so it is tested against fixtures rather than a database.
 */

const SHIFT = {
  departmentId: "dept-er",
  startsAt: new Date("2026-08-12T11:00:00Z"),
  endsAt: new Date("2026-08-12T19:00:00Z"),
};

function staff(overrides: Partial<TierCandidate> & { id: string }): TierCandidate {
  return {
    seniorityHours: null,
    seniorityRank: null,
    payType: "STRAIGHT",
    hireDate: null,
    departmentIds: [],
    availabilities: [],
    ...overrides,
  };
}

/** An AVAILABLE window that overlaps SHIFT. */
const AVAILABLE_WINDOW = {
  startsAt: new Date("2026-08-12T07:00:00Z"),
  endsAt: new Date("2026-08-12T19:00:00Z"),
  status: "AVAILABLE" as const,
};

describe("windowsOverlap", () => {
  it("is true for genuinely overlapping windows", () => {
    expect(windowsOverlap(AVAILABLE_WINDOW, SHIFT)).toBe(true);
  });

  it("is false for a window that only touches the shift start", () => {
    expect(
      windowsOverlap(
        { startsAt: new Date("2026-08-12T03:00:00Z"), endsAt: SHIFT.startsAt },
        SHIFT
      )
    ).toBe(false);
  });

  it("is false for a window on another day", () => {
    expect(
      windowsOverlap(
        {
          startsAt: new Date("2026-08-14T11:00:00Z"),
          endsAt: new Date("2026-08-14T19:00:00Z"),
        },
        SHIFT
      )
    ).toBe(false);
  });
});

describe("tierFor", () => {
  it("puts department staff whose available time covers the shift in tier 1", () => {
    const er = { departmentIds: ["dept-er"] };
    expect(tierFor(staff({ id: "a", ...er, availabilities: [AVAILABLE_WINDOW] }), SHIFT)).toBe(1);
    const mid = new Date("2026-08-12T15:00:00Z");
    const twoBlocks = [
      { ...AVAILABLE_WINDOW, endsAt: mid },
      { ...AVAILABLE_WINDOW, startsAt: mid },
    ];
    expect(tierFor(staff({ id: "b", ...er, availabilities: twoBlocks }), SHIFT)).toBe(1);
    expect(tierFor(staff({ id: "c", ...er, availabilities: twoBlocks.slice(0, 1) }), SHIFT)).toBe(2);
  });

  it("puts department staff who didn't enter availability in tier 2, not nowhere", () => {
    const er = { departmentIds: ["dept-er"] };
    expect(tierFor(staff({ id: "a", ...er }), SHIFT)).toBe(2);
    expect(tierFor(staff({ id: "b", ...er, availabilities: [{ ...AVAILABLE_WINDOW, status: "TENTATIVE" }] }), SHIFT)).toBe(2);
  });

  it("puts straight-time staff from another department in tier 2", () => {
    expect(tierFor(staff({ id: "e", departmentIds: ["dept-icu"] }), SHIFT)).toBe(2);
    expect(tierFor(staff({ id: "f", departmentIds: [] }), SHIFT)).toBe(2);
    expect(tierFor(staff({ id: "g", departmentIds: ["dept-icu"], availabilities: [AVAILABLE_WINDOW] }), SHIFT)).toBe(2);
  });

  it("puts anyone it would be overtime for in tier 3, in any department", () => {
    expect(tierFor(staff({ id: "o1", departmentIds: ["dept-er"], payType: "OVERTIME" }), SHIFT)).toBe(3);
    expect(tierFor(staff({ id: "o2", departmentIds: ["dept-icu"], payType: "OVERTIME" }), SHIFT)).toBe(3);
  });

  it("excludes anyone explicitly UNAVAILABLE for the window, in any department", () => {
    const inDept = staff({
      id: "g",
      departmentIds: ["dept-er"],
      availabilities: [{ ...AVAILABLE_WINDOW, status: "UNAVAILABLE" }],
    });
    const otherDept = staff({
      id: "h",
      departmentIds: ["dept-icu"],
      availabilities: [{ ...AVAILABLE_WINDOW, status: "UNAVAILABLE" }],
    });
    expect(tierFor(inDept, SHIFT)).toBeNull();
    expect(tierFor(otherDept, SHIFT)).toBeNull();
  });
});

describe("buildTierRoster", () => {
  const senior = staff({
    id: "senior",
    seniorityRank: 1,
    departmentIds: ["dept-er"],
    availabilities: [AVAILABLE_WINDOW],
  });
  const midByRank = staff({
    id: "mid",
    seniorityRank: 4,
    departmentIds: ["dept-er"],
    availabilities: [AVAILABLE_WINDOW],
  });
  const unrankedEarlyHire = staff({
    id: "early",
    hireDate: new Date("2010-01-01"),
    departmentIds: ["dept-er"],
    availabilities: [AVAILABLE_WINDOW],
  });
  const mostHours = staff({
    id: "hours",
    seniorityHours: 12000,
    departmentIds: ["dept-er"],
    availabilities: [AVAILABLE_WINDOW],
  });
  const otherDept = staff({ id: "other", seniorityRank: 3, departmentIds: ["dept-icu"] });
  const overtime = staff({ id: "overtime", seniorityHours: 20000, payType: "OVERTIME", departmentIds: ["dept-er"] });
  const refused = staff({
    id: "refused",
    departmentIds: ["dept-er"],
    availabilities: [{ ...AVAILABLE_WINDOW, status: "UNAVAILABLE" }],
  });

  const pool = [unrankedEarlyHire, midByRank, otherDept, refused, overtime, mostHours, senior];

  it("buckets each candidate into exactly one tier", () => {
    const roster = buildTierRoster(SHIFT, pool);
    expect(roster[1].map((c) => c.id)).toEqual(["hours", "senior", "mid", "early"]);
    expect(roster[2].map((c) => c.id)).toEqual(["other"]);
    expect(roster[3].map((c) => c.id)).toEqual(["overtime"]);
  });

  it("orders each tier most-senior-first, hours before rank before neither", () => {
    const roster = buildTierRoster(SHIFT, pool);
    // uploaded hours < rank 1 < rank 4 < (unranked, however early the hire date).
    expect(roster[1].map((c) => c.id)).toEqual(["hours", "senior", "mid", "early"]);
  });

  it("never includes an UNAVAILABLE candidate in any tier", () => {
    const roster = buildTierRoster(SHIFT, pool);
    const everyone = [...roster[1], ...roster[2], ...roster[3]].map((c) => c.id);
    expect(everyone).not.toContain("refused");
  });

  it("does not mutate the input pool", () => {
    const before = pool.map((c) => c.id);
    buildTierRoster(SHIFT, pool);
    expect(pool.map((c) => c.id)).toEqual(before);
  });

  it("carries extra candidate fields through the roster", () => {
    const withExtra = [{ ...senior, email: "senior@example.com" }];
    const roster = buildTierRoster(SHIFT, withExtra);
    expect(roster[1][0].email).toBe("senior@example.com");
  });

  it("candidatesForTier returns the same list as the roster bucket", () => {
    expect(candidatesForTier(SHIFT, pool, 2).map((c) => c.id)).toEqual(["other"]);
  });
});

describe("nextTier", () => {
  it("widens 1 -> 2 -> 3 and then runs out", () => {
    expect(nextTier(1)).toBe(2);
    expect(nextTier(2)).toBe(3);
    expect(nextTier(3)).toBeNull();
  });
});

describe("tierReach", () => {
  const roster = { 1: [staff({ id: "a" })], 2: [], 3: [staff({ id: "b" }), staff({ id: "c" })] };

  it("counts reached people against the tier's current roster", () => {
    const reach = tierReach(roster, [
      { tier: 1, userId: "a" },
      { tier: 1, userId: "a" },
      { tier: 3, userId: "b" },
    ]);
    expect(reach).toEqual({
      1: { candidateCount: 1, reachedCount: 1 },
      2: { candidateCount: 0, reachedCount: 0 },
      3: { candidateCount: 2, reachedCount: 1 },
    });
  });

  it("keeps someone reached in a tier they no longer qualify for in its pool", () => {
    // "x" was contacted in tier 2, then picked up a shift and now sits in no tier-2 bucket.
    const reach = tierReach(roster, [{ tier: 2, userId: "x" }]);
    expect(reach[2]).toEqual({ candidateCount: 1, reachedCount: 1 });
  });

  it("counts someone only in the tier that reached them, not the one they moved to", () => {
    // "b" was contacted in tier 1 at straight time and would now be overtime (tier 3).
    const reach = tierReach(roster, [{ tier: 1, userId: "b" }]);
    expect(reach[1]).toEqual({ candidateCount: 2, reachedCount: 1 });
    expect(reach[3]).toEqual({ candidateCount: 1, reachedCount: 0 });
  });
});
