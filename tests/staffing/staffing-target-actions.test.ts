import { describe, it, expect, vi, beforeEach } from "vitest";

const requireActorMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireActor: requireActorMock }));

const revalidatePathMock = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

const store = vi.hoisted(() => ({
  saveWeeklyTargets: vi.fn(),
  setDateTargets: vi.fn(),
  resetDateTargets: vi.fn(),
  updateShiftTemplate: vi.fn(),
  setShiftPattern: vi.fn(),
}));
vi.mock("@/lib/staffing/store", () => store);

import {
  resetDateTargets,
  saveWeeklyTargets,
  setDateTargets,
  setShiftPattern,
  updateShiftTemplate,
} from "@/app/actions/staffing-targets";

const ADMIN = { id: "admin-1", role: "ADMIN" };

const validWeekly = {
  departmentId: "dept-1",
  changes: [{ templateId: "tpl-d", role: "RN", days: ["MON", "TUE"], before: [4, 4], count: 5 }],
};
const validDates = {
  departmentId: "dept-1",
  dates: ["2030-01-05", "2030-01-06"],
  cells: [{ templateId: "tpl-d", role: "RN", count: 6 }],
  reason: " Census ",
  expected: [{ templateId: "tpl-d", date: "2030-01-05", role: "RN", count: 5 }],
};
const validTemplate = {
  templateId: "tpl-d",
  before: { startMinute: 420, endMinute: 900, leadRequired: true },
  after: { startMinute: 450, endMinute: 930, leadRequired: true },
};

const calls: [string, () => Promise<unknown>, ReturnType<typeof vi.fn>][] = [
  ["saveWeeklyTargets", () => saveWeeklyTargets(validWeekly), store.saveWeeklyTargets],
  ["setDateTargets", () => setDateTargets(validDates), store.setDateTargets],
  [
    "resetDateTargets",
    () => resetDateTargets({ departmentId: "dept-1", dates: validDates.dates, expected: validDates.expected }),
    store.resetDateTargets,
  ],
  ["updateShiftTemplate", () => updateShiftTemplate(validTemplate), store.updateShiftTemplate],
  [
    "setShiftPattern",
    () => setShiftPattern({ departmentId: "dept-1", from: "EIGHT_HOUR", to: "TWELVE_HOUR" }),
    store.setShiftPattern,
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  requireActorMock.mockResolvedValue(ADMIN);
  for (const fn of Object.values(store)) fn.mockResolvedValue({ ok: true, message: "Saved." });
});

describe("staffing target actions: ADMIN only", () => {
  it.each(calls)("%s requires an ADMIN actor", async (_name, call) => {
    await call();
    expect(requireActorMock).toHaveBeenCalledWith("ADMIN");
  });

  it.each(calls)("%s rejects a non-admin and never writes", async (_name, call, storeFn) => {
    requireActorMock.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(call()).rejects.toThrow("FORBIDDEN");
    expect(storeFn).not.toHaveBeenCalled();
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it.each(calls)("%s writes as the signed-in admin and revalidates on success", async (_name, call, storeFn) => {
    await expect(call()).resolves.toEqual({ ok: true, message: "Saved." });
    expect(storeFn).toHaveBeenCalledWith("admin-1", expect.any(Object));
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/departments/[id]/targets", "page");
  });
});

describe("staffing target actions: typed failures, never throws", () => {
  it.each([
    ["a negative count", { ...validWeekly, changes: [{ ...validWeekly.changes[0], count: -1 }] }, "A target can't be below 0."],
    ["a fractional count", { ...validWeekly, changes: [{ ...validWeekly.changes[0], count: 2.5 }] }, "Enter a whole number."],
    ["a count over 99", { ...validWeekly, changes: [{ ...validWeekly.changes[0], count: 100 }] }, "A target can't be above 99."],
    ["an unknown role", { ...validWeekly, changes: [{ ...validWeekly.changes[0], role: "CNA" }] }, undefined],
    ["mismatched before/days", { ...validWeekly, changes: [{ ...validWeekly.changes[0], before: [4] }] }, "Bad change."],
    ["no changes", { ...validWeekly, changes: [] }, "Nothing to save."],
  ])("saveWeeklyTargets returns INVALID for %s", async (_label, input, message) => {
    const result = await saveWeeklyTargets(input);
    expect(result).toMatchObject({ ok: false, reason: "INVALID" });
    if (message) expect(result).toMatchObject({ message });
    expect(store.saveWeeklyTargets).not.toHaveBeenCalled();
  });

  it.each([
    ["an impossible date", { dates: ["2030-02-30"] }, "Pick a valid date."],
    ["no dates", { dates: [] }, "Pick at least one date."],
    ["too many dates", { dates: Array(125).fill("2030-01-05") }, "Change up to 124 dates at a time."],
    ["no numbers", { cells: [] }, "Nothing to save."],
    ["the same number twice", { cells: [validDates.cells[0], validDates.cells[0]] }, "Bad change."],
    ["an overlong reason", { reason: "x".repeat(201) }, "Keep the reason under 200 characters."],
  ])("setDateTargets returns INVALID for %s", async (_label, change, message) => {
    expect(await setDateTargets({ ...validDates, ...change })).toEqual({ ok: false, reason: "INVALID", message });
    expect(store.setDateTargets).not.toHaveBeenCalled();
  });

  it("setDateTargets trims the reason it passes on, and a blank one is none", async () => {
    await setDateTargets(validDates);
    expect(store.setDateTargets).toHaveBeenCalledWith("admin-1", expect.objectContaining({ reason: "Census" }));
    await setDateTargets({ ...validDates, reason: "   " });
    expect(store.setDateTargets).toHaveBeenLastCalledWith("admin-1", expect.objectContaining({ reason: null }));
  });

  it("updateShiftTemplate refuses a zero-length or off-grid shift", async () => {
    expect(
      await updateShiftTemplate({ ...validTemplate, after: { ...validTemplate.after, endMinute: 450 } })
    ).toEqual({ ok: false, reason: "INVALID", message: "A shift can't start and end at the same time." });
    expect(
      await updateShiftTemplate({ ...validTemplate, after: { ...validTemplate.after, startMinute: 455 } })
    ).toMatchObject({ ok: false, reason: "INVALID" });
    expect(store.updateShiftTemplate).not.toHaveBeenCalled();
  });

  it("setShiftPattern returns INVALID for an unknown pattern", async () => {
    expect(await setShiftPattern({ departmentId: "d", from: "EIGHT_HOUR", to: "TEN_HOUR" })).toMatchObject({
      ok: false,
      reason: "INVALID",
    });
  });

  it("passes the store's typed failure through without revalidating", async () => {
    store.saveWeeklyTargets.mockResolvedValue({ ok: false, reason: "STALE", message: "Someone else changed these numbers." });
    expect(await saveWeeklyTargets(validWeekly)).toEqual({
      ok: false,
      reason: "STALE",
      message: "Someone else changed these numbers.",
    });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});
