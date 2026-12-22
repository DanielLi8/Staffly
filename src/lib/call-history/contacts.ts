/**
 * Who was contacted about a shift and what each of them answered. Pure.
 *
 * Bids and declines hold only a worker's latest answer (a withdrawn bid is
 * deleted), so an answer that was taken back is recovered from the response
 * log (`RESPONSE_ACTION`) or, for older callouts, from the outreach attempt.
 */
import type { BidDurationScope, BidStatus, Channel, DeliveryStatus, OutreachResponse } from "@prisma/client";
import { RESPONSE_ACTION } from "@/lib/outreach/response-log";

export interface ContactPerson {
  id: string;
  name: string;
  position: string | null;
  department: string | null;
}

export interface ContactMessage {
  channel: Channel;
  status: DeliveryStatus;
  /** Recorded without anything going out (no texting service was connected). */
  notSent: boolean;
  at: Date;
}

export type ContactAnswer =
  | { kind: "AWARDED" | "BID" | "NOT_CHOSEN"; at: Date; partial: { startsAt: Date; endsAt: Date } | "UNSPECIFIED" | null }
  | { kind: "DECLINED"; at: Date | null; via: Channel }
  | { kind: "WITHDREW"; at: Date | null }
  | { kind: "NONE" };

export interface ContactRow {
  person: ContactPerson;
  /** First message to them; null for someone who answered in the app without being contacted. */
  contactedAt: Date | null;
  messages: ContactMessage[];
  answer: ContactAnswer;
}

export interface ContactInputs {
  attempts: {
    user: ContactPerson;
    channel: Channel;
    status: DeliveryStatus;
    response: OutreachResponse | null;
    respondedAt: Date | null;
    providerMessageId: string | null;
    createdAt: Date;
  }[];
  bids: {
    worker: ContactPerson;
    status: BidStatus;
    durationScope: BidDurationScope;
    partialStartsAt: Date | null;
    partialEndsAt: Date | null;
    createdAt: Date;
  }[];
  declines: { user: ContactPerson; source: Channel; updatedAt: Date }[];
  /** Activity rows of the shift; only the response log ones are read. */
  activities: { action: string; actor: ContactPerson; createdAt: Date }[];
}

const RESPONSE_ACTIONS: string[] = Object.values(RESPONSE_ACTION);

function latest(dates: (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((max, d) => (d && (!max || d > max) ? d : max), null);
}

export function buildContactRows({ attempts, bids, declines, activities }: ContactInputs): ContactRow[] {
  const responses = activities.filter((a) => RESPONSE_ACTIONS.includes(a.action));
  const people = new Map<string, ContactPerson>();
  for (const p of [
    ...attempts.map((a) => a.user),
    ...bids.map((b) => b.worker),
    ...declines.map((d) => d.user),
    ...responses.map((r) => r.actor),
  ]) {
    people.set(p.id, p);
  }

  const answerOf = (id: string): ContactAnswer => {
    const mine = responses.filter((r) => r.actor.id === id);
    const lastAt = (action: string) => latest(mine.filter((r) => r.action === action).map((r) => r.createdAt));

    const bid = bids.find((b) => b.worker.id === id);
    if (bid) {
      return {
        kind: bid.status === "SELECTED" ? "AWARDED" : bid.status === "NOT_SELECTED" ? "NOT_CHOSEN" : "BID",
        at: lastAt(RESPONSE_ACTION.BID) ?? bid.createdAt,
        partial:
          bid.durationScope === "FULL"
            ? null
            : bid.partialStartsAt && bid.partialEndsAt
              ? { startsAt: bid.partialStartsAt, endsAt: bid.partialEndsAt }
              : "UNSPECIFIED",
      };
    }
    const decline = declines.find((d) => d.user.id === id);
    if (decline) return { kind: "DECLINED", at: decline.updatedAt, via: decline.source };

    const replies = attempts.filter((a) => a.user.id === id && a.response);
    const legacyDecline = replies.find((a) => a.response === "DECLINED");
    if (mine.length > 0 || replies.some((a) => a.response === "ACCEPTED")) {
      return { kind: "WITHDREW", at: lastAt(RESPONSE_ACTION.WITHDREW) };
    }
    if (legacyDecline) return { kind: "DECLINED", at: legacyDecline.respondedAt, via: legacyDecline.channel };
    return { kind: "NONE" };
  };

  return Array.from(people.values())
    .map((person): ContactRow => {
      const messages = attempts
        .filter((a) => a.user.id === person.id)
        .map((a) => ({
          channel: a.channel,
          status: a.status,
          notSent: a.status === "QUEUED" && !a.providerMessageId,
          at: a.createdAt,
        }))
        .sort((a, b) => a.at.getTime() - b.at.getTime());
      return { person, contactedAt: messages[0]?.at ?? null, messages, answer: answerOf(person.id) };
    })
    .sort(
      (a, b) =>
        (a.contactedAt?.getTime() ?? Infinity) - (b.contactedAt?.getTime() ?? Infinity) ||
        a.person.name.localeCompare(b.person.name)
    );
}

export interface ContactSummary {
  contacted: number;
  offered: number;
  declined: number;
  withdrew: number;
  noAnswer: number;
}

export function summarizeContacts(rows: ContactRow[]): ContactSummary {
  const count = (test: (r: ContactRow) => boolean) => rows.filter(test).length;
  return {
    contacted: count((r) => r.messages.length > 0),
    offered: count((r) => ["AWARDED", "BID", "NOT_CHOSEN"].includes(r.answer.kind)),
    declined: count((r) => r.answer.kind === "DECLINED"),
    withdrew: count((r) => r.answer.kind === "WITHDREW"),
    noAnswer: count((r) => r.answer.kind === "NONE"),
  };
}
