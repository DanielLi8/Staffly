import type { PhoneCallResult } from "@prisma/client";
import { hospitalDate, hospitalInstant, hospitalMonthDay, hospitalTime } from "@/lib/timezone";

/**
 * Phone calls a scheduler made and wrote down. PURE: shared by the form, the
 * server action, the shift's activity log and the daily log. A call is a note
 * only: "said yes" never bids for a shift or puts anyone on one.
 */

/** The `ShiftActivity` a call about a shift also writes, so the shift's own log shows it. */
export const PHONE_CALL_ACTION = "PHONE_CALL_RECORDED";

export const PHONE_CALL_NOTE_MAX = 500;

/** Calls are written down as they happen, or while catching up on the last few days. */
export const PHONE_CALL_MAX_AGE_DAYS = 7;

/** In the order the form offers them. */
export const PHONE_CALL_RESULTS: { value: PhoneCallResult; label: string }[] = [
  { value: "NO_ANSWER", label: "No answer" },
  { value: "LEFT_MESSAGE", label: "Left a message" },
  { value: "SAID_YES", label: "Said yes" },
  { value: "SAID_NO", label: "Said no" },
  { value: "WILL_CALL_BACK", label: "Will call back" },
  { value: "OTHER", label: "Other" },
];

export const PHONE_CALL_RESULT_LABEL = Object.fromEntries(
  PHONE_CALL_RESULTS.map((r) => [r.value, r.label])
) as Record<PhoneCallResult, string>;

/** Why a call can't be recorded for this time, or null. A few minutes ahead is only clock drift. */
export function callTimeProblem(calledAt: Date, now: Date): string | null {
  if (calledAt.getTime() > now.getTime() + 5 * 60_000) return "The call can't be in the future.";
  const oldest = hospitalInstant(hospitalDate(new Date(now.getTime() - PHONE_CALL_MAX_AGE_DAYS * 86_400_000)));
  if (calledAt < oldest) return `Calls can be added up to ${PHONE_CALL_MAX_AGE_DAYS} days back.`;
  return null;
}

/** "No answer. Will try again after lunch." */
export function callOutcome(call: { result: PhoneCallResult; note: string | null }): string {
  const label = PHONE_CALL_RESULT_LABEL[call.result];
  if (!call.note) return `${label}.`;
  return call.result === "OTHER" ? call.note : `${label}. ${call.note}`;
}

/** The line on the shift's own activity log, which is dated by when it was written down. */
export function callActivityDetails(call: {
  staffName: string;
  calledAt: Date;
  result: PhoneCallResult;
  note: string | null;
}): string {
  return `Called ${call.staffName} on ${hospitalMonthDay(call.calledAt)} at ${hospitalTime(call.calledAt)}. ${callOutcome(call)}`;
}
