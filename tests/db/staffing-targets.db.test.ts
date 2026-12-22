import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { addDaysToKey } from "@/lib/timezone";
import {
  loadStaffingTargets,
  resetDateTargets,
  saveWeeklyTargets,
  setDateTargets,
  setShiftPattern,
  setTargetOverride,
  todayKey,
  updateShiftTemplate,
} from "@/lib/staffing/store";
import { buildTargetBook, effectiveTarget } from "@/lib/staffing/targets";

/**
 * The staffing targets store against real Postgres: every write leaves an
 * audit row naming who changed what, a stale or concurrent write is refused
 * rather than silently overwriting, and overrides win for their date only.
 *
 * Runs only via `pnpm test:db`, against a SEEDED, DISPOSABLE database. It
 * works on the Emergency department (the seed gives it no targets) and puts
 * the department back the way it found it.
 */

let deptId: string;
let adminId: string;
let day: { id: string; startMinute: number; endMinute: number; leadRequired: boolean };
let night: { id: string };
const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI"] as const;

async function reset() {
  await db.staffingTargetOverride.deleteMany({ where: { template: { departmentId: deptId } } });
  await db.staffingTarget.deleteMany({ where: { template: { departmentId: deptId } } });
  await db.auditLog.deleteMany({ where: { targetType: "Department", targetId: deptId } });
  await db.shiftTemplate.update({ where: { id: day.id }, data: { startMinute: 420, endMinute: 900, leadRequired: true } });
  await db.department.update({ where: { id: deptId }, data: { shiftPattern: "EIGHT_HOUR" } });
}

async function auditRows() {
  return db.auditLog.findMany({ where: { targetType: "Department", targetId: deptId }, orderBy: { createdAt: "asc" } });
}

beforeAll(async () => {
  const [er, admin] = await Promise.all([
    db.department.findUniqueOrThrow({ where: { code: "ER" } }),
    db.user.findUniqueOrThrow({ where: { email: "admin@staffly.com" } }),
  ]);
  deptId = er.id;
  adminId = admin.id;
  day = await db.shiftTemplate.findUniqueOrThrow({ where: { departmentId_code: { departmentId: deptId, code: "D" } } });
  night = await db.shiftTemplate.findUniqueOrThrow({ where: { departmentId_code: { departmentId: deptId, code: "N" } } });
  await reset();
});

afterAll(async () => {
  if (deptId) await reset();
  await db.$disconnect();
});

describe("staffing targets store (Postgres)", () => {
  it("every department has the default 8 h and 12 h shift definitions", async () => {
    const templates = await db.shiftTemplate.findMany({ where: { departmentId: deptId }, orderBy: { code: "asc" } });
    expect(templates.map((t) => [t.code, t.pattern, t.startMinute, t.endMinute])).toEqual([
      ["D", "EIGHT_HOUR", 420, 900],
      ["D12", "TWELVE_HOUR", 420, 1140],
      ["E", "EIGHT_HOUR", 900, 1380],
      ["N", "EIGHT_HOUR", 1380, 420],
      ["N12", "TWELVE_HOUR", 1140, 420],
    ]);
  });

  it("saves a weekday number for Mon-Fri and audits who changed it", async () => {
    const result = await saveWeeklyTargets(adminId, {
      departmentId: deptId,
      changes: [{ templateId: day.id, role: "RN", days: [...WEEKDAYS], before: [0, 0, 0, 0, 0], count: 4 }],
    });
    expect(result).toEqual({ ok: true, message: "Saved 1 change." });

    const rows = await db.staffingTarget.findMany({ where: { templateId: day.id, role: "RN" } });
    expect(rows.map((r) => r.dayOfWeek).sort()).toEqual(["FRI", "MON", "THU", "TUE", "WED"]);
    expect(rows.every((r) => r.count === 4 && r.setById === adminId)).toBe(true);

    const [audit] = await auditRows();
    expect(audit).toMatchObject({ actorId: adminId, action: "STAFFING_TARGET_CHANGED", targetId: deptId });
    expect(audit.metadata).toMatchObject({ templateCode: "D", role: "RN", days: [...WEEKDAYS], before: [0, 0, 0, 0, 0], after: 4 });

    const view = await loadStaffingTargets(deptId);
    expect(view?.history[0]).toMatchObject({ actorName: "Sarah Chen", line: "Day RN, Weekdays: 0 → 4" });
  });

  it("refuses a save made from stale numbers, writing nothing", async () => {
    const before = (await auditRows()).length;
    const result = await saveWeeklyTargets(adminId, {
      departmentId: deptId,
      changes: [{ templateId: day.id, role: "RN", days: ["MON"], before: [3], count: 6 }],
    });
    expect(result).toMatchObject({ ok: false, reason: "STALE" });
    expect((await auditRows()).length).toBe(before);
    expect((await db.staffingTarget.findFirstOrThrow({ where: { templateId: day.id, role: "RN", dayOfWeek: "MON" } })).count).toBe(4);
  });

  it("lets only one of two admins saving from the same numbers win", async () => {
    const change = (count: number) =>
      saveWeeklyTargets(adminId, {
        departmentId: deptId,
        changes: [{ templateId: day.id, role: "RN", days: ["MON"], before: [4], count }],
      });
    const results = await Promise.all([change(5), change(7)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "STALE")).toHaveLength(1);
    const winner = results[0].ok ? 5 : 7;
    expect((await db.staffingTarget.findFirstOrThrow({ where: { templateId: day.id, role: "RN", dayOfWeek: "MON" } })).count).toBe(winner);
  });

  it("an override wins for its date only, and setting it back to the usual number removes it", async () => {
    const today = todayKey();
    // The next Tuesday at least a week out, so the usual Day RN is 4.
    let date = addDaysToKey(today, 7);
    while (new Date(`${date}T12:00:00Z`).getUTCDay() !== 2) date = addDaysToKey(date, 1);

    const set = await setTargetOverride(adminId, { templateId: day.id, date, role: "RN", count: 6, reason: "Census", expected: null });
    expect(set).toMatchObject({ ok: true });

    const [weekly, overrides] = await Promise.all([
      db.staffingTarget.findMany({ where: { templateId: day.id } }),
      db.staffingTargetOverride.findMany({ where: { templateId: day.id } }),
    ]);
    const book = buildTargetBook(weekly, overrides);
    expect(effectiveTarget(book, day.id, date, "RN")).toMatchObject({ count: 6, usual: 4, source: "OVERRIDE" });
    expect(effectiveTarget(book, day.id, addDaysToKey(date, 7), "RN")).toMatchObject({ count: 4, source: "WEEKLY" });

    // Someone else's view of "no override yet" is now stale.
    expect(
      await setTargetOverride(adminId, { templateId: day.id, date, role: "RN", count: 7, reason: null, expected: null })
    ).toMatchObject({ ok: false, reason: "STALE" });

    const back = await setTargetOverride(adminId, { templateId: day.id, date, role: "RN", count: 4, reason: null, expected: 6 });
    expect(back).toMatchObject({ ok: true });
    expect(await db.staffingTargetOverride.count({ where: { templateId: day.id } })).toBe(0);

    const actions = (await auditRows()).slice(-2).map((r) => r.action);
    expect(actions).toEqual(["STAFFING_OVERRIDE_SET", "STAFFING_OVERRIDE_REMOVED"]);
  });

  it("refuses an override for a past date", async () => {
    const yesterday = addDaysToKey(todayKey(), -1);
    expect(
      await setTargetOverride(adminId, { templateId: day.id, date: yesterday, role: "RN", count: 2, reason: null, expected: null })
    ).toMatchObject({ ok: false, reason: "PAST_DATE" });
  });

  it("sets many dates in one save, keeping an exception only where the number differs from usual", async () => {
    // A Friday to Sunday: usual Day RN is 4 on the Friday, 0 on the weekend.
    let friday = addDaysToKey(todayKey(), 14);
    while (new Date(`${friday}T12:00:00Z`).getUTCDay() !== 5) friday = addDaysToKey(friday, 1);
    const dates = [friday, addDaysToKey(friday, 1), addDaysToKey(friday, 2)];
    const cells = [
      { templateId: day.id, role: "RN" as const, count: 4 },
      { templateId: night.id, role: "PSW" as const, count: 2 },
    ];
    const save = (over: Partial<Parameters<typeof setDateTargets>[1]> = {}) =>
      setDateTargets(adminId, { departmentId: deptId, dates, cells, reason: "Extra beds", expected: [], ...over });
    const auditsBefore = (await auditRows()).length;

    expect(await save()).toEqual({ ok: true, message: "Saved for 3 dates." });
    const rows = await db.staffingTargetOverride.findMany({
      where: { template: { departmentId: deptId }, date: { in: dates } },
      orderBy: [{ role: "asc" }, { date: "asc" }],
    });
    expect(rows.map((o) => [o.role, o.date, o.count, o.reason])).toEqual([
      ["RN", dates[1], 4, "Extra beds"],
      ["RN", dates[2], 4, "Extra beds"],
      ...dates.map((d) => ["PSW", d, 2, "Extra beds"]),
    ]);
    // One history line per number, not one per date.
    expect((await auditRows()).slice(auditsBefore).map((r) => r.action)).toEqual(["STAFFING_DATES_SET", "STAFFING_DATES_SET"]);

    // The same page again: what it saw (no exceptions) is out of date now.
    expect(await save()).toMatchObject({ ok: false, reason: "STALE" });
    const expected = rows.map(({ templateId, date, role, count }) => ({ templateId, date, role, count }));
    expect(await save({ expected })).toMatchObject({ ok: false, reason: "NO_CHANGE" });

    expect(await resetDateTargets(adminId, { departmentId: deptId, dates, expected: [] })).toMatchObject({ reason: "STALE" });
    expect(await resetDateTargets(adminId, { departmentId: deptId, dates, expected })).toEqual({
      ok: true,
      message: "3 dates are back to the usual numbers.",
    });
    expect(await db.staffingTargetOverride.count({ where: { templateId: { in: [day.id, night.id] }, date: { in: dates } } })).toBe(0);
    expect(await resetDateTargets(adminId, { departmentId: deptId, dates, expected: [] })).toMatchObject({ reason: "NO_CHANGE" });
  });

  it("lets only one of two admins saving the same dates win", async () => {
    const dates = [addDaysToKey(todayKey(), 40), addDaysToKey(todayKey(), 41)];
    const save = (count: number) =>
      setDateTargets(adminId, {
        departmentId: deptId,
        dates,
        cells: [{ templateId: night.id, role: "RN", count }],
        reason: null,
        expected: [],
      });
    const results = await Promise.all([save(5), save(7)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "STALE")).toHaveLength(1);
    const rows = await db.staffingTargetOverride.findMany({ where: { templateId: night.id, date: { in: dates } } });
    expect(rows.map((r) => r.count)).toEqual(results[0].ok ? [5, 5] : [7, 7]);
  });

  it("refuses the whole save when any picked date is in the past, or a shift is another department's", async () => {
    const other = await db.shiftTemplate.findFirstOrThrow({ where: { departmentId: { not: deptId } } });
    const base = { departmentId: deptId, reason: null, expected: [] };
    expect(
      await setDateTargets(adminId, {
        ...base,
        dates: [todayKey(), addDaysToKey(todayKey(), -1)],
        cells: [{ templateId: day.id, role: "RN", count: 9 }],
      })
    ).toMatchObject({ ok: false, reason: "PAST_DATE" });
    expect(
      await setDateTargets(adminId, { ...base, dates: [todayKey()], cells: [{ templateId: other.id, role: "RN", count: 9 }] })
    ).toMatchObject({ ok: false, reason: "NOT_FOUND" });
    expect(await db.staffingTargetOverride.count({ where: { count: 9 } })).toBe(0);
  });

  it("changes shift times and length, refusing a stale edit", async () => {
    const before = { startMinute: 420, endMinute: 900, leadRequired: true };
    const after = { startMinute: 450, endMinute: 930, leadRequired: false };
    expect(await updateShiftTemplate(adminId, { templateId: day.id, before, after })).toMatchObject({ ok: true });
    expect(await updateShiftTemplate(adminId, { templateId: day.id, before, after: before })).toMatchObject({
      ok: false,
      reason: "STALE",
    });

    expect(await setShiftPattern(adminId, { departmentId: deptId, from: "EIGHT_HOUR", to: "TWELVE_HOUR" })).toMatchObject({ ok: true });
    expect(await setShiftPattern(adminId, { departmentId: deptId, from: "EIGHT_HOUR", to: "TWELVE_HOUR" })).toMatchObject({
      ok: false,
      reason: "STALE",
    });

    const view = await loadStaffingTargets(deptId);
    expect(view?.history.slice(0, 2).map((h) => h.line)).toEqual([
      "Switched from 8-hour shifts to 12-hour shifts",
      "Day shift: 07:00-15:00 → 07:30-15:30, Team Lead no longer required",
    ]);
  });
});
