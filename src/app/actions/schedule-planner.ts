"use server";

/**
 * Schedule planner actions (`/admin/departments/[id]/planner`): save a
 * person's rotation, start / edit / discard the unit's draft, publish it.
 * An ADMIN for any unit, a MANAGER for the units they manage; a unit clerk only
 * looks (`/worker/location/draft`). Bad input and routine races come back typed, never thrown. The DB work is
 * in `src/lib/schedule-planner/store.ts`.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth";
import { SHIFT_MANAGER_ROLES } from "@/lib/authz";
import { requireManagedDepartment } from "@/lib/authz/managed-departments";
import { notifyStaffOfPostedSchedule } from "@/lib/notifications";
import {
  createPlan,
  discardPlan,
  fillLiveFromRotation,
  placePlannedShift,
  publishPlan,
  removePlannedShift,
  saveRotation,
  type FillResult,
  type PersonDay,
  type PlacePlannedResult,
  type PlanResult,
} from "@/lib/schedule-planner/store";
import { loadRotationEditor, type RotationEditorData } from "@/lib/schedule-planner/load";
import { isDayKey } from "@/lib/staffing/targets";
import { isMonthKey } from "@/lib/unit-schedule/month";
import { MAX_REASON_LENGTH } from "@/lib/unit-schedule/place";

const id = z.string().min(1);
const dayKey = z.string().refine(isDayKey, "Pick a valid date.");

const planSchema = z.object({ departmentId: id, planId: id });
const createSchema = z.object({
  departmentId: id,
  firstMonth: z.string().refine(isMonthKey, "Pick a month."),
  months: z.number().int(),
});
const rotationSchema = z.object({
  departmentId: id,
  userId: id,
  weeks: z.number().int(),
  startsOn: dayKey,
  days: z.array(z.object({ dayIndex: z.number().int(), templateId: id })).max(100),
  expectedVersion: z.number().int().nullable(),
});
const placeSchema = planSchema.extend({
  userId: id,
  date: dayKey,
  templateId: id,
  replacesId: id.nullable(),
  reason: z.string().trim().max(MAX_REASON_LENGTH, `Keep the reason under ${MAX_REASON_LENGTH} characters.`).nullable(),
});
const personSchema = z.object({ departmentId: id, userId: id });
const fillSchema = personSchema.extend({ from: dayKey, to: dayKey });
const removeSchema = planSchema.extend({ id });

const firstIssue = (error: z.ZodError) => error.errors[0]?.message ?? "Check the values and try again.";

function revalidatePlanner() {
  revalidatePath("/admin/departments/[id]/planner", "page");
  revalidatePath("/admin/schedule-planner");
}

export async function startSchedulePlan(raw: unknown): Promise<FillResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await createPlan(actor.id, parsed.data);
  if (result.ok) revalidatePlanner();
  return result;
}

export async function saveStaffRotation(raw: unknown): Promise<FillResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = rotationSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await saveRotation(actor.id, parsed.data);
  if (result.ok) revalidatePlanner();
  return result;
}

/** One person's rotation and what the editor needs, for opening it from the unit schedule. */
export async function getStaffRotation(raw: unknown): Promise<RotationEditorData | null> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = personSchema.safeParse(raw);
  if (!parsed.success) return null;
  await requireManagedDepartment(actor, parsed.data.departmentId);
  return loadRotationEditor(parsed.data.departmentId, parsed.data.userId);
}

/** Put a person on the live schedule from their saved rotation, for a range of days. */
export async function fillFromStaffRotation(raw: unknown): Promise<FillResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = fillSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await fillLiveFromRotation(actor.id, parsed.data);
  if (result.ok) {
    revalidatePath("/admin/departments/[id]/schedule", "page");
    revalidatePath("/admin/schedule");
  }
  return result;
}

export async function placeDraftShift(raw: unknown): Promise<PlacePlannedResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = placeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "BLOCKED", message: firstIssue(parsed.error), issues: [] };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  return placePlannedShift(parsed.data);
}

export async function removeDraftShift(raw: unknown): Promise<PlanResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = removeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  return removePlannedShift(parsed.data);
}

export async function discardSchedulePlan(raw: unknown): Promise<PlanResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await discardPlan(actor.id, parsed.data);
  if (result.ok) revalidatePlanner();
  return result;
}

export async function publishSchedulePlan(
  raw: unknown
): Promise<{ ok: true; message: string } | { ok: false; message: string; conflicts: PersonDay[] }> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error), conflicts: [] };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await publishPlan(actor.id, parsed.data);
  if (!result.ok) return result;
  await notifyStaffOfPostedSchedule({ schedule: result.period, people: result.notify });
  revalidatePlanner();
  revalidatePath("/admin/departments/[id]/schedule", "page");
  revalidatePath("/admin/schedule");
  return { ok: true, message: result.message };
}
