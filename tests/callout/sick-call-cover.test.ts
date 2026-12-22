// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createFakeDb, createFakeState, type FakeStaff, type FakeState } from "./fake-db";

/**
 * A cover callout posted for a sick call never pages the worker who called in
 * sick, even though they'd otherwise sit in tier 1 (same department, matching
 * position, available). Everyone else is reached as usual.
 */

const holder = vi.hoisted(() => ({ db: null as unknown as Record<string, unknown> }));
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_target, prop: string) => (holder.db as Record<string, unknown>)[prop],
    }
  ),
}));

// A stand-in Twilio client: outreach "sends" are recorded, never leave the process.
const twilioSends = vi.hoisted(() => ({
  messages: { create: vi.fn().mockResolvedValue({ sid: "SM-stub" }) },
  calls: { create: vi.fn().mockResolvedValue({ sid: "CA-stub" }) },
}));
vi.mock("@/lib/outreach/twilio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/outreach/twilio")>()),
  getTwilioClient: () => twilioSends,
  twilioConfig: () => ({ fromNumber: "+15550000000" }),
}));

vi.mock("@/lib/inngest/client", () => ({
  isInngestConfigured: () => false,
  sendCalloutEvent: vi.fn().mockResolvedValue({ sent: false }),
}));

import { advanceCampaignTier, startCalloutCampaign } from "@/lib/callout/campaign";

const HOUR_MS = 60 * 60_000;
// Relative to now, never fixed dates (see "Server-action validation" in AGENTS.md).
const SHIFT_START = new Date(Date.now() + 24 * HOUR_MS);
const SHIFT_END = new Date(SHIFT_START.getTime() + 12 * HOUR_MS);
const VERIFIED = new Date(Date.now() - 30 * 24 * HOUR_MS);
const AVAILABLE = [{ startsAt: SHIFT_START, endsAt: SHIFT_END, status: "AVAILABLE" as const }];

function staff(overrides: Partial<FakeStaff> & { id: string; phone: string }): FakeStaff {
  return {
    name: overrides.id,
    email: `${overrides.id}@example.com`,
    phoneVerifiedAt: VERIFIED,
    position: "Registered Nurse",
    seniorityRank: null,
    hireDate: null,
    departmentIds: ["dept-er"],
    availabilities: AVAILABLE,
    ...overrides,
  };
}

const SICK = staff({ id: "sick-nurse", phone: "+14165550101" });
const COLLEAGUE = staff({ id: "colleague", phone: "+14165550102" });
const OTHER_DEPT = staff({ id: "icu-nurse", phone: "+14165550103", departmentIds: ["dept-icu"], availabilities: [] });

let state: FakeState;

function setup(sickCalls: FakeState["sickCalls"]) {
  state = createFakeState({
    staff: [SICK, COLLEAGUE, OTHER_DEPT],
    shift: { id: "cover-shift", startsAt: SHIFT_START, endsAt: SHIFT_END },
    sickCalls,
  });
  holder.db = createFakeDb(state) as unknown as Record<string, unknown>;
}

const textsTo = (phone: string) =>
  twilioSends.messages.create.mock.calls.filter(([arg]) => arg.to === phone).length;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("cover callout for a sick call", () => {
  it("never texts the worker who called in sick, through every tier", async () => {
    setup([{ workerId: SICK.id, coverShiftId: "cover-shift" }]);
    await startCalloutCampaign("cover-shift");
    await advanceCampaignTier("cover-shift", { actorId: "scheduler-1" });
    await advanceCampaignTier("cover-shift", { actorId: "scheduler-1" });

    expect(textsTo(SICK.phone!)).toBe(0);
    expect(state.attempts.filter((a) => a.userId === SICK.id)).toEqual([]);
    expect(textsTo(COLLEAGUE.phone!)).toBe(1);
    expect(textsTo(OTHER_DEPT.phone!)).toBe(1);
  });

  it("still reaches a worker whose sick call was for a different shift (control)", async () => {
    setup([{ workerId: SICK.id, coverShiftId: "some-other-cover" }]);
    await startCalloutCampaign("cover-shift");

    expect(textsTo(SICK.phone!)).toBe(1);
    expect(textsTo(COLLEAGUE.phone!)).toBe(1);
  });
});
