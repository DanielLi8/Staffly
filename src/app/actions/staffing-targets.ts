"use server";

/**
 * Staffing targets page actions (`/admin/departments/[id]/targets`). The
 * targets page is the ONLY place the weekly numbers are edited (captain
 * decision projected-edit-scope).
 *
 * ADMIN only via `requireActor("ADMIN")`, which throws for auth like every
 * other action. Bad input and routine races come back as a typed
 * `StaffingResult`, never a throw (CLAUDE.md "Server-action validation").
 * The DB work, locking and audit rows live in `src/lib/staffing/store.ts`.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth";
import {
  resetDateTargets as resetDateTargetsInStore,
  saveWeeklyTargets as saveWeeklyTargetsInStore,
  setDateTargets as setDateTargetsInStore,
  setShiftPattern as setShiftPatternInStore,
  updateShiftTemplate as updateShiftTemplateInStore,
  type StaffingResult,
} from "@/lib/staffing/store";
import { DAYS_OF_WEEK, MAX_OVERRIDE_DATES, MAX_OVERRIDE_REASON_LENGTH, MAX_TARGET_COUNT, isDayKey } from "@/lib/staffing/targets";
import { STAFFING_ROLES } from "@/lib/staffing/roles";
import { SHIFT_PATTERNS, TEMPLATE_TIMES_MESSAGE, validateTemplateTimes } from "@/lib/staffing/templates";

const id = z.string().min(1);
const count = z
  .number({ invalid_type_error: "Enter a whole number." })
  .int("Enter a whole number.")
  .min(0, "A target can't be below 0.")
  .max(MAX_TARGET_COUNT, `A target can't be above ${MAX_TARGET_COUNT}.`);
const role = z.enum(STAFFING_ROLES as [(typeof STAFFING_ROLES)[number], ...(typeof STAFFING_ROLES)[number][]]);
const day = z.enum(DAYS_OF_WEEK as [(typeof DAYS_OF_WEEK)[number], ...(typeof DAYS_OF_WEEK)[number][]]);
const pattern = z.enum(SHIFT_PATTERNS as [(typeof SHIFT_PATTERNS)[number], ...(typeof SHIFT_PATTERNS)[number][]]);
const dayKey = z.string().refine(isDayKey, "Pick a valid date.");
const reason = z
  .string()
  .trim()
  .max(MAX_OVERRIDE_REASON_LENGTH, `Keep the reason under ${MAX_OVERRIDE_REASON_LENGTH} characters.`)
  .nullish()
  .transform((r) => (r ? r : null));

const saveWeeklySchema = z.object({
  departmentId: id,
  changes: z
    .array(
      z
        .object({
          templateId: id,
          role,
          days: z.array(day).min(1).max(7),
          before: z.array(count),
          count,
        })
        .refine((c) => c.before.length === c.days.length && new Set(c.days).size === c.days.length, "Bad change.")
    )
    .min(1, "Nothing to save."),
});

const dates = z
  .array(dayKey)
  .min(1, "Pick at least one date.")
  .max(MAX_OVERRIDE_DATES, `Change up to ${MAX_OVERRIDE_DATES} dates at a time.`);
const seenOverrides = z.array(z.object({ templateId: id, date: dayKey, role, count }));

const setDatesSchema = z.object({
  departmentId: id,
  dates,
  cells: z
    .array(z.object({ templateId: id, role, count }))
    .min(1, "Nothing to save.")
    .refine((cells) => new Set(cells.map((c) => `${c.templateId}|${c.role}`)).size === cells.length, "Bad change."),
  reason,
  expected: seenOverrides,
});

const resetDatesSchema = z.object({ departmentId: id, dates, expected: seenOverrides });

const templateTimes = z.object({
  startMinute: z.number().int(),
  endMinute: z.number().int(),
  leadRequired: z.boolean(),
});
const updateTemplateSchema = z.object({ templateId: id, before: templateTimes, after: templateTimes });

const setPatternSchema = z.object({ departmentId: id, from: pattern, to: pattern });

function invalid(error: z.ZodError): StaffingResult {
  return { ok: false, reason: "INVALID", message: error.issues[0]?.message ?? "Check the values and try again." };
}

function settle(result: StaffingResult): StaffingResult {
  if (result.ok) {
    revalidatePath("/admin/departments/[id]/targets", "page");
    revalidatePath("/admin/staffing-targets");
    revalidatePath("/admin/departments/[id]/schedule", "page");
  }
  return result;
}

/** Save the weekly matrix: each change sets one shift x role to `count` on `days`. */
export async function saveWeeklyTargets(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = saveWeeklySchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  return settle(await saveWeeklyTargetsInStore(actor.id, parsed.data));
}

/** Set shift x role numbers on every picked date (back to the usual number removes the override). */
export async function setDateTargets(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = setDatesSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  return settle(await setDateTargetsInStore(actor.id, parsed.data));
}

/** Put every number on the picked dates back to the usual week. */
export async function resetDateTargets(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = resetDatesSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  return settle(await resetDateTargetsInStore(actor.id, parsed.data));
}

export async function updateShiftTemplate(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = updateTemplateSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  const timesError = validateTemplateTimes(parsed.data.after.startMinute, parsed.data.after.endMinute);
  if (timesError) return { ok: false, reason: "INVALID", message: TEMPLATE_TIMES_MESSAGE[timesError] };
  return settle(await updateShiftTemplateInStore(actor.id, parsed.data));
}

/** Switch a department between 8-hour (D/E/N) and 12-hour (D/N) shifts. */
export async function setShiftPattern(raw: unknown): Promise<StaffingResult> {
  const actor = await requireActor("ADMIN");
  const parsed = setPatternSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  return settle(await setShiftPatternInStore(actor.id, parsed.data));
}
