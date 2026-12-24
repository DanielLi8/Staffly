"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import {
  callActivityDetails,
  callTimeProblem,
  PHONE_CALL_ACTION,
  PHONE_CALL_NOTE_MAX,
  PHONE_CALL_RESULTS,
} from "@/lib/phone-calls/calls";
import { ROSTER_ROLES } from "@/lib/roles/access-role";
import { positionMatchesRole } from "@/lib/shifts/role-match";
import { hospitalInstant, hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";
import { formatShiftRange } from "@/lib/utils";

export interface CallableStaff {
  id: string;
  name: string;
  position: string | null;
  department: string | null;
  phone: string | null;
}

export interface CallShiftOption {
  id: string;
  label: string;
}

export interface CallShiftOptions {
  /** Open shifts this person's position fits. */
  open: CallShiftOption[];
  /** Shifts they are on, from yesterday to two weeks out. */
  theirs: CallShiftOption[];
}

export type RecordCallResult = { ok: true } | { ok: false; error: string };

const STAFF_LIMIT = 8;
const SHIFT_LIMIT = 40;

/** Active staff to pick from by name; for a shift, the people whose position fits it come first. */
export async function searchCallableStaff(query: string, shiftId?: string): Promise<CallableStaff[]> {
  await requireAuth("ADMIN");
  const words = query.trim().slice(0, 100).split(/\s+/).filter(Boolean);
  const [staff, shift] = await Promise.all([
    db.user.findMany({
      where: {
        role: { in: ROSTER_ROLES },
        deactivatedAt: null,
        AND: words.map((word) => ({ name: { contains: word, mode: "insensitive" as const } })),
      },
      select: { id: true, name: true, position: true, department: true, phone: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    shiftId ? db.shift.findUnique({ where: { id: shiftId }, select: { roleNeeded: true } }) : null,
  ]);
  if (!shift) return staff.slice(0, STAFF_LIMIT);
  const fits = staff.filter((s) => positionMatchesRole(s.position, shift.roleNeeded));
  return [...fits, ...staff.filter((s) => !fits.includes(s))].slice(0, STAFF_LIMIT);
}

/** The shifts a call to this person is likely to be about. */
export async function loadCallShiftOptions(staffId: string): Promise<CallShiftOptions> {
  await requireAuth("ADMIN");
  const now = Date.now();
  const select = {
    id: true,
    startsAt: true,
    endsAt: true,
    roleNeeded: true,
    department: { select: { name: true } },
  } as const;
  const [person, open, theirs] = await Promise.all([
    db.user.findUnique({ where: { id: staffId }, select: { position: true } }),
    db.shift.findMany({
      where: { status: "OPEN", endsAt: { gt: new Date(now) } },
      select,
      orderBy: { startsAt: "asc" },
    }),
    db.shift.findMany({
      where: {
        assignedWorkerId: staffId,
        status: "ASSIGNED",
        endsAt: { gt: new Date(now - 86_400_000) },
        startsAt: { lt: new Date(now + 14 * 86_400_000) },
      },
      select,
      orderBy: { startsAt: "asc" },
      take: SHIFT_LIMIT,
    }),
  ]);
  const option = (s: (typeof open)[number]): CallShiftOption => ({
    id: s.id,
    label: `${hospitalWeekday(s.startsAt)}, ${hospitalMonthDay(s.startsAt)}, ${formatShiftRange(s.startsAt, s.endsAt)}, ${s.department.name}`,
  });
  return {
    open: open.filter((s) => positionMatchesRole(person?.position, s.roleNeeded)).slice(0, SHIFT_LIMIT).map(option),
    theirs: theirs.map(option),
  };
}

const recordSchema = z.object({
  staffId: z.string().min(1),
  shiftId: z.string().min(1).nullable(),
  result: z.enum(PHONE_CALL_RESULTS.map((r) => r.value) as [string, ...string[]]),
  note: z.string().trim().max(PHONE_CALL_NOTE_MAX),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minute: z.number().int().min(0).max(1439),
});

export interface RecordCallInput {
  staffId: string;
  shiftId: string | null;
  result: (typeof PHONE_CALL_RESULTS)[number]["value"];
  note: string;
  /** The hospital day and minute of day the call was made. */
  day: string;
  minute: number;
}

/**
 * Write down a phone call. Schedulers only, like the rest of the callout work.
 * It never bids, declines or assigns: those have their own paths.
 */
export async function recordPhoneCall(input: RecordCallInput): Promise<RecordCallResult> {
  const session = await requireAuth("ADMIN");
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check who you called, the time and the result." };

  const { staffId, shiftId, day, minute } = parsed.data;
  const result = parsed.data.result as RecordCallInput["result"];
  const note = parsed.data.note || null;
  if (result === "OTHER" && !note) return { ok: false, error: "Add a note to say what happened." };
  const now = new Date();
  const entered = hospitalInstant(day, minute);
  // A call made this very minute keeps its seconds, so the daily log lists it
  // after whatever was done just before it.
  const sinceEntered = now.getTime() - entered.getTime();
  const calledAt = sinceEntered >= 0 && sinceEntered < 60_000 ? now : entered;
  const problem = callTimeProblem(calledAt, now);
  if (problem) return { ok: false, error: problem };

  const [staff, shift] = await Promise.all([
    db.user.findFirst({ where: { id: staffId, role: { in: ROSTER_ROLES } }, select: { name: true } }),
    shiftId ? db.shift.findUnique({ where: { id: shiftId }, select: { id: true } }) : null,
  ]);
  if (!staff) return { ok: false, error: "Pick who you called from the list." };
  if (shiftId && !shift) return { ok: false, error: "That shift no longer exists. Pick another." };

  await db.$transaction(async (tx) => {
    await tx.phoneCall.create({
      data: { staffId, shiftId, recordedById: session.user.id, result, note, calledAt },
    });
    if (shiftId) {
      await tx.shiftActivity.create({
        data: {
          shiftId,
          actorId: session.user.id,
          action: PHONE_CALL_ACTION,
          details: callActivityDetails({ staffName: staff.name, calledAt, result, note }),
        },
      });
    }
  });

  revalidatePath("/admin/daily-log");
  if (shiftId) revalidatePath(`/admin/shifts/${shiftId}`);
  return { ok: true };
}
