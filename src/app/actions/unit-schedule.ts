"use server";

/**
 * Unit schedule entry grid actions (`/admin/departments/[id]/schedule`):
 * place a shift, take one off, and set one day's needed number.
 *
 * Placing and removing: ADMIN anywhere, a MANAGER in the units they manage.
 * Needed numbers: ADMIN only, like the staffing targets page. Bad input and routine
 * races come back typed, never thrown (AGENTS.md "Server-action validation").
 * The DB work lives in `src/lib/unit-schedule/place.ts` and, for needed
 * numbers, the staffing targets store.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth";
import { SHIFT_MANAGER_ROLES } from "@/lib/authz";
import { requireManagedDepartment } from "@/lib/authz/managed-departments";
import {
  MAX_REASON_LENGTH,
  placeUnitShift as placeInStore,
  removeUnitShift as removeInStore,
  type PlaceResult,
  type RemoveResult,
} from "@/lib/unit-schedule/place";
import { setTargetOverride as setTargetOverrideInStore, type StaffingResult } from "@/lib/staffing/store";
import { isDayKey, MAX_TARGET_COUNT } from "@/lib/staffing/targets";
import { STAFFING_ROLES } from "@/lib/staffing/roles";

const id = z.string().min(1);
const dayKey = z.string().refine(isDayKey, "Pick a valid date.");
const reason = z
  .string()
  .trim()
  .max(MAX_REASON_LENGTH, `Keep the reason under ${MAX_REASON_LENGTH} characters.`)
  .nullish()
  .transform((r) => (r ? r : null));

const placeSchema = z.object({
  departmentId: id,
  userId: id,
  date: dayKey,
  templateId: id,
  reason,
});
const removeSchema = z.object({
  departmentId: id,
  shiftId: id,
  version: z.number().int().min(0),
});
const count = z
  .number({ invalid_type_error: "Enter a whole number." })
  .int("Enter a whole number.")
  .min(0, "A number can't be below 0.")
  .max(MAX_TARGET_COUNT, `A number can't be above ${MAX_TARGET_COUNT}.`);
const needSchema = z.object({
  templateId: id,
  date: dayKey,
  role: z.enum(STAFFING_ROLES as [(typeof STAFFING_ROLES)[number], ...(typeof STAFFING_ROLES)[number][]]),
  count,
  reason,
  expected: count.nullable(),
});

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the values and try again.";
}

function revalidateSchedules() {
  revalidatePath("/admin/departments/[id]/schedule", "page");
  revalidatePath("/admin/schedule");
}

/** Put a roster member on one of the unit's shifts for a day, straight from the grid (no callout). */
export async function placeUnitShift(raw: unknown): Promise<PlaceResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = placeSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      reason: "INVALID",
      message: firstIssue(parsed.error),
      issues: [],
    };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await placeInStore(actor.id, parsed.data);
  if (result.ok) revalidateSchedules();
  return result;
}

/** Take a future assigned shift off the grid (it is cancelled, never deleted). */
export async function removeUnitShift(raw: unknown): Promise<RemoveResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const parsed = removeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  await requireManagedDepartment(actor, parsed.data.departmentId);
  const result = await removeInStore(actor.id, parsed.data);
  if (result.ok) revalidateSchedules();
  return result;
}

/**
 * Set how many of a role one shift needs on one date - the running count's
 * "needed" number. Stored as that date's staffing target override (back to
 * the usual number removes it), with the targets page's locking, STALE check
 * and audit row.
 */
export async function setUnitNeed(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = needSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "INVALID", message: firstIssue(parsed.error) };
  const result = await setTargetOverrideInStore(actor.id, parsed.data);
  if (result.ok) {
    revalidateSchedules();
    revalidatePath("/admin/departments/[id]/targets", "page");
  }
  return result;
}
