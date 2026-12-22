/**
 * The sick call and callout history (ADMIN-only; the pages enforce the role).
 *
 * An entry is either a sick call (with the cover callout posted for it, if any)
 * or a callout for an ordinary open shift. A cover callout is never its own
 * entry: it belongs to the sick call it covers. Nothing here filters on
 * status, so filled, cancelled and closed calls stay in the history.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { isAutomaticCalloutActivity } from "@/lib/callout/conflict";
import { isChannelShown } from "@/lib/outreach";
import { buildContactRows, type ContactRow } from "./contacts";
import { personWhere, shiftFilterWhere, type HistoryFilters } from "./filters";
import { calloutOutcome, sickCallOutcome, type CalloutShiftState, type Outcome } from "./outcome";

export const HISTORY_PAGE_SIZE = 25;

/** A posted shift that went out on callout and isn't covering a sick call. */
const ORDINARY_CALLOUT: Prisma.ShiftWhereInput = {
  coversSickCall: { is: null },
  OR: [{ campaign: { isNot: null } }, { outreachAttempts: { some: {} } }],
};

const calloutStateSelect = {
  id: true,
  status: true,
  startsAt: true,
  endsAt: true,
  assignedWorker: { select: { name: true } },
  sickCall: { select: { id: true, worker: { select: { name: true } } } },
} satisfies Prisma.ShiftSelect;

type CalloutStateRow = Prisma.ShiftGetPayload<{ select: typeof calloutStateSelect }>;

function calloutState(shift: CalloutStateRow): CalloutShiftState {
  return {
    status: shift.status,
    endsAt: shift.endsAt,
    assignedName: shift.assignedWorker?.name ?? null,
    sickName: shift.sickCall?.worker.name ?? null,
  };
}

/* --------------------------------------------------------------------- list */

export interface HistoryListEntry {
  /** The sick call's id, or the posted shift's id for an ordinary callout. */
  id: string;
  type: "sick" | "callout";
  /** Who called in sick; null for an ordinary callout. */
  sickName: string | null;
  departmentName: string;
  roleNeeded: string;
  startsAt: Date;
  endsAt: Date;
  /** People contacted to fill the shift; null when no callout was posted. */
  contactedCount: number | null;
  outcome: Outcome;
}

export interface HistoryPage {
  entries: HistoryListEntry[];
  total: number;
  page: number;
  pageCount: number;
}

const attemptsForCount = { select: { userId: true, channel: true } } as const;

function countContacted(attempts: { userId: string; channel: Parameters<typeof isChannelShown>[0] }[]): number {
  return new Set(attempts.filter((a) => isChannelShown(a.channel)).map((a) => a.userId)).size;
}

export async function loadHistoryPage(filters: HistoryFilters, now: Date = new Date()): Promise<HistoryPage> {
  const shiftWhere = shiftFilterWhere(filters);
  const person = personWhere(filters.name);

  const sickWhere: Prisma.SickCallWhereInput = {
    shift: shiftWhere,
    ...(person
      ? {
          OR: [
            { worker: person },
            { coverShift: { assignedWorker: person } },
            { coverShift: { sickCall: { worker: person } } },
          ],
        }
      : {}),
  };
  const calloutWhere: Prisma.ShiftWhereInput = {
    AND: [
      ORDINARY_CALLOUT,
      shiftWhere,
      person ? { OR: [{ assignedWorker: person }, { sickCall: { worker: person } }] } : {},
    ],
  };
  const wantSick = filters.type !== "callout";
  const wantCallouts = filters.type !== "sick";

  const [sickTotal, calloutTotal] = await Promise.all([
    wantSick ? db.sickCall.count({ where: sickWhere }) : 0,
    wantCallouts ? db.shift.count({ where: calloutWhere }) : 0,
  ]);
  const total = sickTotal + calloutTotal;
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const page = Math.min(filters.page, pageCount);
  const end = page * HISTORY_PAGE_SIZE;

  // Two tables, one order (latest shift first): merge the keys each could
  // contribute up to this page, then load only the rows actually shown.
  const [sickKeys, calloutKeys] = await Promise.all([
    wantSick
      ? db.sickCall.findMany({
          where: sickWhere,
          orderBy: [{ shift: { startsAt: "desc" } }, { id: "desc" }],
          take: end,
          select: { id: true, shift: { select: { startsAt: true } } },
        })
      : [],
    wantCallouts
      ? db.shift.findMany({
          where: calloutWhere,
          orderBy: [{ startsAt: "desc" }, { id: "desc" }],
          take: end,
          select: { id: true, startsAt: true },
        })
      : [],
  ]);
  const shown = [
    ...sickKeys.map((k) => ({ id: k.id, startsAt: k.shift.startsAt })),
    ...calloutKeys,
  ]
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime() || (a.id < b.id ? 1 : -1))
    .slice(end - HISTORY_PAGE_SIZE, end)
    .map((k) => k.id);

  const [sickCalls, callouts] = await Promise.all([
    db.sickCall.findMany({
      where: { id: { in: shown } },
      select: {
        id: true,
        status: true,
        worker: { select: { name: true } },
        shift: {
          select: { startsAt: true, endsAt: true, roleNeeded: true, department: { select: { name: true } } },
        },
        coverShift: { select: { ...calloutStateSelect, outreachAttempts: attemptsForCount } },
      },
    }),
    db.shift.findMany({
      where: { id: { in: shown } },
      select: {
        ...calloutStateSelect,
        roleNeeded: true,
        department: { select: { name: true } },
        outreachAttempts: attemptsForCount,
      },
    }),
  ]);

  const byId = new Map<string, HistoryListEntry>();
  for (const s of sickCalls) {
    byId.set(s.id, {
      id: s.id,
      type: "sick",
      sickName: s.worker.name,
      departmentName: s.shift.department.name,
      roleNeeded: s.shift.roleNeeded,
      startsAt: s.shift.startsAt,
      endsAt: s.shift.endsAt,
      contactedCount: s.coverShift ? countContacted(s.coverShift.outreachAttempts) : null,
      outcome: sickCallOutcome(
        { status: s.status, shiftEndsAt: s.shift.endsAt, cover: s.coverShift && calloutState(s.coverShift) },
        now
      ),
    });
  }
  for (const c of callouts) {
    byId.set(c.id, {
      id: c.id,
      type: "callout",
      sickName: null,
      departmentName: c.department.name,
      roleNeeded: c.roleNeeded,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      contactedCount: countContacted(c.outreachAttempts),
      outcome: calloutOutcome(calloutState(c), now),
    });
  }

  return { entries: shown.flatMap((id) => byId.get(id) ?? []), total, page, pageCount };
}

/* ------------------------------------------------------------------- detail */

export interface HistoryEvent {
  id: string;
  action: string;
  details: string | null;
  at: Date;
  /** Null when the callout engine did it on its own. */
  actorName: string | null;
}

export interface HistoryDetail {
  type: "sick" | "callout";
  departmentName: string;
  roleNeeded: string;
  unit: string;
  startsAt: Date;
  endsAt: Date;
  /** The shift this entry is about (the sick worker's, or the posted one). */
  shiftId: string;
  sickCall: {
    workerName: string;
    recordedByName: string;
    recordedAt: Date;
    note: string | null;
  } | null;
  /** The shift that went out on callout; null when no callout was posted. */
  callout: { shiftId: string; startsAt: Date; endsAt: Date } | null;
  outcome: Outcome;
  contacts: ContactRow[];
  events: HistoryEvent[];
  /** Whoever took the shift called in sick too: that sick call's own entry. */
  nextSickCall: { id: string; workerName: string } | null;
}

const personSelect = { select: { id: true, name: true, position: true, department: true } } as const;

const activitiesSelect = {
  orderBy: { createdAt: "asc" },
  select: { id: true, action: true, details: true, createdAt: true, actor: personSelect },
} satisfies Prisma.Shift$activitiesArgs;

const calloutDetailSelect = {
  ...calloutStateSelect,
  unit: true,
  roleNeeded: true,
  department: { select: { name: true } },
  activities: activitiesSelect,
  outreachAttempts: {
    select: {
      channel: true,
      status: true,
      response: true,
      respondedAt: true,
      providerMessageId: true,
      createdAt: true,
      user: personSelect,
    },
  },
  bids: {
    select: {
      status: true,
      durationScope: true,
      partialStartsAt: true,
      partialEndsAt: true,
      createdAt: true,
      worker: personSelect,
    },
  },
  declines: { select: { source: true, updatedAt: true, user: personSelect } },
} satisfies Prisma.ShiftSelect;

type CalloutDetailRow = Prisma.ShiftGetPayload<{ select: typeof calloutDetailSelect }>;

function contactsOf(shift: CalloutDetailRow): ContactRow[] {
  return buildContactRows({
    ...shift,
    // Channels that are switched off stay out of every outreach view.
    attempts: shift.outreachAttempts.filter((a) => isChannelShown(a.channel)),
  });
}

function toEvent(a: CalloutDetailRow["activities"][number]): HistoryEvent {
  return {
    id: a.id,
    action: a.action,
    details: a.details,
    at: a.createdAt,
    actorName: isAutomaticCalloutActivity(a) ? null : a.actor.name,
  };
}

/** One entry in full, or null when `id` is not in the history. */
export async function loadHistoryDetail(id: string, now: Date = new Date()): Promise<HistoryDetail | null> {
  const sickCall = await db.sickCall.findUnique({
    where: { id },
    select: {
      status: true,
      note: true,
      createdAt: true,
      worker: { select: { name: true } },
      recordedBy: { select: { name: true } },
      shift: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          unit: true,
          roleNeeded: true,
          department: { select: { name: true } },
          // Only the sick call itself: what happened to the shift before it is
          // the shift page's story.
          activities: { ...activitiesSelect, where: { action: { startsWith: "SICK_CALL_" } } },
        },
      },
      coverShift: { select: calloutDetailSelect },
    },
  });

  if (sickCall) {
    const { shift, coverShift: cover } = sickCall;
    const events = [
      ...shift.activities,
      // "Cover callout posted" above already says it.
      ...(cover?.activities.filter((a) => a.action !== "SHIFT_CREATED") ?? []),
    ];
    return {
      type: "sick",
      departmentName: shift.department.name,
      roleNeeded: shift.roleNeeded,
      unit: shift.unit,
      startsAt: shift.startsAt,
      endsAt: shift.endsAt,
      shiftId: shift.id,
      sickCall: {
        workerName: sickCall.worker.name,
        recordedByName: sickCall.recordedBy.name,
        recordedAt: sickCall.createdAt,
        note: sickCall.note,
      },
      callout: cover && { shiftId: cover.id, startsAt: cover.startsAt, endsAt: cover.endsAt },
      outcome: sickCallOutcome(
        { status: sickCall.status, shiftEndsAt: shift.endsAt, cover: cover && calloutState(cover) },
        now
      ),
      contacts: cover ? contactsOf(cover) : [],
      events: events.map(toEvent).sort((a, b) => a.at.getTime() - b.at.getTime()),
      nextSickCall: nextSickCall(cover),
    };
  }

  const shift = await db.shift.findFirst({
    where: { AND: [{ id }, ORDINARY_CALLOUT] },
    select: calloutDetailSelect,
  });
  if (!shift) return null;
  return {
    type: "callout",
    departmentName: shift.department.name,
    roleNeeded: shift.roleNeeded,
    unit: shift.unit,
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
    shiftId: shift.id,
    sickCall: null,
    callout: { shiftId: shift.id, startsAt: shift.startsAt, endsAt: shift.endsAt },
    outcome: calloutOutcome(calloutState(shift), now),
    contacts: contactsOf(shift),
    events: shift.activities.map(toEvent),
    nextSickCall: nextSickCall(shift),
  };
}

function nextSickCall(shift: CalloutStateRow | null): HistoryDetail["nextSickCall"] {
  return shift?.sickCall ? { id: shift.sickCall.id, workerName: shift.sickCall.worker.name } : null;
}
