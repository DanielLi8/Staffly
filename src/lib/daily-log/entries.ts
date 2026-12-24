import { PHONE_CALL_ACTION } from "@/lib/phone-calls/calls";

/**
 * Turns the day's raw rows into the lines of the daily log. PURE: no DB.
 * Rows come from several tables (shift activity, the audit log, phone calls,
 * denied swaps); ./load.ts reads them and words them.
 */

export type LogKind = "call" | "contact" | "answer" | "shift" | "schedule" | "swap" | "staff";

export interface LogEntry {
  id: string;
  at: Date;
  kind: LogKind;
  title: string;
  details: string | null;
  /** Null = the app did it by itself. */
  actorName: string | null;
  shift: { id: string; label: string } | null;
  /** Who was messaged by this step. */
  contacted: string[];
  /** The separate steps behind a line that stands for several. */
  steps: { id: string; at: Date; text: string }[];
}

/** A line plus what decides which lines are folded together. */
export interface RawEntry extends LogEntry {
  /** Lines next to each other with the same key are one job done in bulk; null = never folded. */
  bulk: { key: string; title: (count: number) => string } | null;
}

/** Below this, separate lines are easier to follow than a folded one. */
const BULK_MIN = 4;

/** Which part of the day's work a `ShiftActivity` action belongs to. */
export function kindOfActivity(action: string): LogKind {
  if (action === PHONE_CALL_ACTION) return "call";
  if (action === "BID_PLACED" || action === "BID_WITHDRAWN" || action === "SHIFT_DECLINED") return "answer";
  if (action.startsWith("CALLOUT_")) return "contact";
  if (action.endsWith("_REASSIGNED")) return "swap";
  if (action === "UNIT_SCHEDULE_ENTERED" || action === "ROTATION_FILLED") return "schedule";
  return "shift";
}

export interface ContactAttempt {
  shiftId: string;
  tier: number;
  name: string;
  at: Date;
}

export interface OutreachStep {
  id: string;
  shiftId: string;
  action: string;
  at: Date;
}

/** Each tier's messages go out right after its activity row is written. */
const OUTREACH_ACTIONS = ["CALLOUT_TIER1_SENT", "CALLOUT_ESCALATED"];

/**
 * The people each outreach step messaged, by activity id: the latest outreach
 * step on that shift at or before the message (a second of slack for the two
 * clocks involved). People picked by hand (tier 0) are already named in their
 * own line.
 */
export function contactedBySteps(steps: OutreachStep[], attempts: ContactAttempt[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const outreach = steps
    .filter((s) => OUTREACH_ACTIONS.includes(s.action))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const attempt of attempts) {
    if (attempt.tier === 0) continue;
    const step = outreach.filter((s) => s.shiftId === attempt.shiftId && s.at.getTime() <= attempt.at.getTime() + 1000).pop();
    if (!step) continue;
    const names = result.get(step.id) ?? [];
    if (!names.includes(attempt.name)) names.push(attempt.name);
    result.set(step.id, names);
  }
  return result;
}

/** Oldest first, with bulk jobs (a schedule being entered, a seniority upload) folded into one line each. */
export function buildDailyLog(raw: RawEntry[]): LogEntry[] {
  const sorted = [...raw].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  const runs: RawEntry[][] = [];
  for (const entry of sorted) {
    const run = runs[runs.length - 1];
    if (run && entry.bulk && run[0].bulk?.key === entry.bulk.key) run.push(entry);
    else runs.push([entry]);
  }
  return runs.flatMap((run) => {
    const { bulk, ...first } = run[0];
    if (!bulk || run.length < BULK_MIN) return run.map(({ bulk: _bulk, ...entry }) => entry);
    return [
      {
        ...first,
        title: bulk.title(run.length),
        details: null,
        shift: null,
        steps: run.map((e) => ({
          id: e.id,
          at: e.at,
          text: [e.details ?? e.title, e.shift?.label].filter(Boolean).join(" "),
        })),
      },
    ];
  });
}

/** "2 phone calls, 14 people messaged, 3 shifts posted"; null when none of those happened. */
export function daySummary(counts: { calls: number; messaged: number; posted: number; assigned: number }): string | null {
  const plural = (n: number, one: string, many: string) => (n === 0 ? null : `${n} ${n === 1 ? one : many}`);
  const parts = [
    plural(counts.calls, "phone call", "phone calls"),
    plural(counts.messaged, "person messaged", "people messaged"),
    plural(counts.posted, "shift posted", "shifts posted"),
    plural(counts.assigned, "shift awarded", "shifts awarded"),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}
