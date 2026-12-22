import type { Channel, DeliveryStatus } from "@prisma/client";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { formatShiftRange } from "@/lib/utils";
import { hospitalMonthDay, hospitalTime } from "@/lib/timezone";
import type { ContactAnswer, ContactMessage, ContactRow } from "@/lib/call-history/contacts";

const CHANNEL_LABEL: Record<Channel, string> = {
  IN_APP: "App alert",
  SMS: "Text",
  VOICE: "Phone call",
  EMAIL: "Email",
};

const STATUS_LABEL: Record<DeliveryStatus, string> = {
  QUEUED: "waiting to send",
  SENT: "sent",
  DELIVERED: "delivered",
  FAILED: "failed",
  ANSWERED: "answered",
};

const DECLINED_VIA: Record<Channel, string> = {
  IN_APP: "in the app",
  SMS: "by text",
  VOICE: "by phone",
  EMAIL: "by email",
};

/** "Dec 20, 6:01 PM": a callout can run over midnight, so the day is always shown. */
function when(at: Date): string {
  return `${hospitalMonthDay(at)}, ${hospitalTime(at)}`;
}

function messageLabel(m: ContactMessage): string {
  return `${CHANNEL_LABEL[m.channel]} ${m.notSent ? "not sent" : STATUS_LABEL[m.status]}`;
}

function answerText(answer: ContactAnswer): { main: string; sub: string | null; strong: boolean } {
  switch (answer.kind) {
    case "AWARDED":
    case "BID":
    case "NOT_CHOSEN": {
      const part =
        answer.partial === null
          ? ""
          : answer.partial === "UNSPECIFIED"
            ? " for part of the shift"
            : ` for ${formatShiftRange(answer.partial.startsAt, answer.partial.endsAt)}`;
      const main =
        answer.kind === "AWARDED"
          ? `Bid${part}, got the shift`
          : answer.kind === "NOT_CHOSEN"
            ? `Bid${part}, not chosen`
            : `Bid${part}`;
      return { main, sub: when(answer.at), strong: answer.kind === "AWARDED" };
    }
    case "DECLINED":
      return {
        main: `Said no ${DECLINED_VIA[answer.via]}`,
        sub: answer.at && when(answer.at),
        strong: false,
      };
    case "WITHDREW":
      return { main: "Bid, then took it back", sub: answer.at && when(answer.at), strong: false };
    case "NONE":
      return { main: "No answer", sub: null, strong: false };
  }
}

/**
 * Everyone contacted about a shift, in the order they were contacted. The answer sits
 * next to the name so a phone shows both without scrolling sideways.
 */
export function ContactTable({ rows }: { rows: ContactRow[] }) {
  return (
    <ScrollAreaX label="People contacted">
      <table className="w-full min-w-[36rem] text-sm">
        <thead>
          <tr className="text-left text-xs text-neutral-500">
            <th scope="col" className="pb-2 pr-4 font-medium">Staff</th>
            <th scope="col" className="pb-2 pr-4 font-medium">Answer</th>
            <th scope="col" className="pb-2 pr-4 font-medium">Contacted</th>
            <th scope="col" className="pb-2 font-medium">How</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.map(({ person, contactedAt, messages, answer }) => {
            const { main, sub, strong } = answerText(answer);
            return (
              <tr key={person.id} className="align-top">
                <th scope="row" className="py-2.5 pr-4 text-left font-medium text-neutral-900">
                  {person.name}
                  <span className="block text-xs font-normal text-neutral-500">
                    {[person.position, person.department].filter(Boolean).join(", ")}
                  </span>
                </th>
                <td className="py-2.5 pr-4">
                  <span
                    className={
                      strong
                        ? "font-semibold text-emerald-800"
                        : answer.kind === "NONE"
                          ? "text-neutral-500"
                          : "text-neutral-900"
                    }
                  >
                    {main}
                  </span>
                  {sub && <span className="block text-xs tabular-nums text-neutral-500">{sub}</span>}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums text-neutral-700">
                  {contactedAt ? when(contactedAt) : "Not contacted"}
                </td>
                <td className="py-2.5 text-neutral-700">
                  {messages.length === 0
                    ? "Answered in the app"
                    : messages.map((m, i) => (
                        <span key={i} className={m.status === "FAILED" ? "block text-accent-700" : "block"}>
                          {messageLabel(m)}
                        </span>
                      ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollAreaX>
  );
}
