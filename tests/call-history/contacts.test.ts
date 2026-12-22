import { describe, expect, it } from "vitest";
import { buildContactRows, summarizeContacts, type ContactInputs } from "@/lib/call-history/contacts";

const at = (minute: number) => new Date(Date.UTC(2030, 0, 10, 12, minute));
const person = (id: string) => ({ id, name: id, position: "Registered Nurse", department: "ER" });

function attempt(id: string, minute: number, over: Partial<ContactInputs["attempts"][number]> = {}) {
  return {
    user: person(id),
    channel: "IN_APP" as const,
    status: "DELIVERED" as const,
    response: null,
    respondedAt: null,
    providerMessageId: null,
    createdAt: at(minute),
    ...over,
  };
}

const bid = (id: string, over: Partial<ContactInputs["bids"][number]> = {}) => ({
  worker: person(id),
  status: "PENDING" as const,
  durationScope: "FULL" as const,
  partialStartsAt: null,
  partialEndsAt: null,
  createdAt: at(20),
  ...over,
});

const none: ContactInputs = { attempts: [], bids: [], declines: [], activities: [] };

describe("buildContactRows", () => {
  it("lists one row per person in contact order, with uncontacted answerers last", () => {
    const rows = buildContactRows({
      ...none,
      attempts: [attempt("Ben", 5), attempt("Ana", 1), attempt("Ana", 2, { channel: "SMS", status: "QUEUED" })],
      bids: [bid("Zoe")],
    });
    expect(rows.map((r) => [r.person.name, r.contactedAt, r.messages.length])).toEqual([
      ["Ana", at(1), 2],
      ["Ben", at(5), 1],
      ["Zoe", null, 0],
    ]);
    expect(rows[0].messages[1].notSent).toBe(true);
    expect(rows[0].messages[0].notSent).toBe(false);
  });

  it("does not call a text the carrier accepted 'not sent'", () => {
    const [row] = buildContactRows({
      ...none,
      attempts: [attempt("Ana", 1, { channel: "SMS", status: "QUEUED", providerMessageId: "SM1" })],
    });
    expect(row.messages[0].notSent).toBe(false);
  });

  it("reads each answer, including one that was taken back", () => {
    const rows = buildContactRows({
      attempts: ["Won", "Lost", "No", "Back", "Old", "Quiet"].map((id, i) =>
        attempt(id, i, id === "Old" ? { channel: "SMS", response: "ACCEPTED", respondedAt: at(9) } : {})
      ),
      bids: [bid("Won", { status: "SELECTED" }), bid("Lost", { status: "NOT_SELECTED" })],
      declines: [{ user: person("No"), source: "SMS", updatedAt: at(11) }],
      activities: [
        { action: "BID_PLACED", actor: person("Back"), createdAt: at(12) },
        { action: "BID_WITHDRAWN", actor: person("Back"), createdAt: at(13) },
        // An admin's own activity never makes them a contact.
        { action: "WORKER_ASSIGNED", actor: person("Admin"), createdAt: at(14) },
      ],
    });
    expect(Object.fromEntries(rows.map((r) => [r.person.name, r.answer.kind]))).toEqual({
      Won: "AWARDED",
      Lost: "NOT_CHOSEN",
      No: "DECLINED",
      Back: "WITHDREW",
      Old: "WITHDREW",
      Quiet: "NONE",
    });
    expect(rows.find((r) => r.person.name === "Back")?.answer).toEqual({ kind: "WITHDREW", at: at(13) });
    expect(summarizeContacts(rows)).toEqual({ contacted: 6, offered: 2, declined: 1, withdrew: 2, noAnswer: 1 });
  });
});
