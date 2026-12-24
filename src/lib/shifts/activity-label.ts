import { RESPONSE_ACTION } from "@/lib/outreach/response-log";
import { PHONE_CALL_ACTION } from "@/lib/phone-calls/calls";
import { SWAP_REASSIGNED_ACTION_LABEL } from "@/lib/shift-swap/audit";

/** What an admin reads for each `ShiftActivity.action`, in the shift's activity log and the call history. */
const ACTIVITY_LABEL: Record<string, string> = {
  SHIFT_CREATED: "Shift created",
  UNIT_SCHEDULE_ENTERED: "Scheduled from the unit schedule",
  SCHEDULE_PUBLISHED: "Published from the schedule planner",
  ROTATION_FILLED: "Scheduled from their rotation",
  WORKER_ASSIGNED: "Worker assigned",
  SHIFT_REOPENED: "Reopened - assignee deactivated",
  SHIFT_CANCELLED: "Shift cancelled",
  SHIFT_CLOSED: "Shift closed",
  SHIFT_TIME_EDITED: "Shift time edited",
  UNCOVERED_HOURS_POSTED: "Uncovered hours posted",
  CALLOUT_STARTED: "Callout opened",
  CALLOUT_TIER1_SENT: "Tier 1 outreach sent",
  CALLOUT_ESCALATED: "Callout escalated",
  CALLOUT_STAFF_ADDED: "Staff added to the callout",
  CALLOUT_HELD: "Callout put on hold",
  CALLOUT_RESUMED: "Callout resumed",
  CALLOUT_STOPPED: "Outreach stopped",
  CALLOUT_EXHAUSTED: "All tiers contacted",
  CALLOUT_FILLED: "Callout closed - shift filled",
  CALLOUT_PAST_START: "Shift start passed unfilled",
  SICK_CALL_RECORDED: "Sick call recorded",
  SICK_CALL_COVER_POSTED: "Cover callout posted",
  SICK_CALL_LEFT_UNCOVERED: "Left uncovered",
  [RESPONSE_ACTION.BID]: "Bid received",
  [RESPONSE_ACTION.WITHDREW]: "Bid withdrawn",
  [RESPONSE_ACTION.DECLINED]: "Shift declined",
  [PHONE_CALL_ACTION]: "Phone call",
  ...SWAP_REASSIGNED_ACTION_LABEL,
};

export function activityLabel(action: string): string {
  return ACTIVITY_LABEL[action] ?? action;
}
