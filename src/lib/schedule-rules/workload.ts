/**
 * The slice of the rule checker that awards, swap approvals and direct
 * assignments act on: rest and hours. PURE: no DB, no clock.
 *
 * `evaluateAssignment` answers every rule; these actions only stop on a true
 * time overlap (blocked in every context) and otherwise WARN about short
 * turnarounds and hours. A warning never blocks: the admin confirms it and
 * proceeds. The server re-runs the check at write time and refuses only
 * warnings the admin has not confirmed (see {@link unconfirmedWarnings}), so a
 * schedule that changed after the page loaded is shown again, never saved
 * silently.
 *
 * The other rules (availability, role, consecutive-day reasons in PLANNING,
 * ...) keep whatever enforcement their own paths already have; adopting them
 * here would be a behaviour change beyond rest and hours.
 */
import type { AssignmentEvaluation, PayTypeClassification, ScheduleIssue, ScheduleRule } from "./types";

/** Stop the action outright: the person would be in two places at once. */
export const WORKLOAD_BLOCK_RULES: readonly ScheduleRule[] = ["OVERLAP"];

/**
 * Warn, then let the admin proceed: short rest or a back-to-back double
 * (`REST_GAP`), reaching the pay-period overtime line (`PAY_PERIOD_HOURS`),
 * and a long run of consecutive days (`CONSECUTIVE_DAYS`).
 */
export const WORKLOAD_WARNING_RULES: readonly ScheduleRule[] = ["REST_GAP", "PAY_PERIOD_HOURS", "CONSECUTIVE_DAYS"];

export interface WorkloadIssue {
  rule: ScheduleRule;
  /** Sentence for the admin (and the nurse), e.g. "8 h rest after Evening 15-23 Sun Dec 20 - minimum is 12 h". */
  message: string;
  /** What the client echoes back to confirm it showed this exact warning. */
  key: string;
}

export interface WorkloadCheck {
  blocks: WorkloadIssue[];
  warnings: WorkloadIssue[];
  /** Pay-period hours before/after and straight time vs overtime. */
  payType: PayTypeClassification;
}

/**
 * The key changes whenever the warning's substance does (another hour, a
 * different neighbouring shift), so confirming "would reach 80 h" does not
 * also confirm "would reach 88 h".
 */
export function workloadIssueKey(issue: Pick<ScheduleIssue, "rule" | "message">): string {
  return `${issue.rule}|${issue.message}`;
}

/**
 * The key for one person's warning when an action checks several people at
 * once (a swap moves two shifts): two people can get the same sentence
 * ("Would reach 76 h of 75 h ..."), so it names the person.
 */
export function personWarningKey(userId: string, issue: Pick<WorkloadIssue, "key">): string {
  return `${userId}|${issue.key}`;
}

function toWorkloadIssue(issue: ScheduleIssue): WorkloadIssue {
  // PAY_PERIOD_HOURS reuses the pay-type reason, which starts lower-case.
  const message = issue.message.charAt(0).toUpperCase() + issue.message.slice(1);
  return { rule: issue.rule, message, key: workloadIssueKey({ rule: issue.rule, message }) };
}

export function workloadCheck(evaluation: AssignmentEvaluation): WorkloadCheck {
  return {
    blocks: evaluation.issues.filter((i) => WORKLOAD_BLOCK_RULES.includes(i.rule)).map(toWorkloadIssue),
    warnings: evaluation.issues.filter((i) => WORKLOAD_WARNING_RULES.includes(i.rule)).map(toWorkloadIssue),
    payType: evaluation.payType,
  };
}

/** The warnings in `check` whose key is not in `confirmed`. */
export function unconfirmedWarnings(check: WorkloadCheck, confirmed: readonly string[]): WorkloadIssue[] {
  const seen = new Set(confirmed);
  return check.warnings.filter((w) => !seen.has(w.key));
}

/**
 * The warnings as one audit sentence for `ShiftActivity.details`, or "" when
 * there are none: "Confirmed despite: 8 h rest after ... - minimum is 12 h."
 */
export function confirmedWarningsNote(warnings: readonly WorkloadIssue[]): string {
  if (warnings.length === 0) return "";
  return ` Confirmed despite: ${warnings.map((w) => w.message).join("; ")}.`;
}
