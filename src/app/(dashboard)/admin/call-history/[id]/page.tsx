import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, Thermometer } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContactTable } from "@/features/call-history/contact-table";
import { OutcomePill } from "@/features/call-history/outcome-pill";
import { getSession } from "@/lib/auth";
import { summarizeContacts, type ContactRow } from "@/lib/call-history/contacts";
import { loadHistoryDetail, type HistoryDetail } from "@/lib/call-history/load";
import { activityLabel } from "@/lib/shifts/activity-label";
import { hospitalDateLong, hospitalWeekday } from "@/lib/timezone";
import { formatDateTime, formatShiftRange } from "@/lib/utils";

export const metadata = { title: "Sick Call History – Staffly" };

export default async function CallHistoryDetailPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker/shifts");

  const entry = await loadHistoryDetail(params.id);
  if (!entry) notFound();

  const { sickCall, callout, nextSickCall } = entry;

  return (
    <div className="space-y-6">
      <Link
        href="/admin/call-history"
        className="inline-flex items-center gap-1 text-sm text-neutral-500 transition-colors hover:text-primary-700"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        All sick calls and callouts
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">
            {sickCall ? `${sickCall.workerName} called in sick` : `Open shift: ${entry.roleNeeded}`}
          </h1>
          <OutcomePill outcome={entry.outcome} />
        </div>
        <p className="text-sm text-neutral-700 tabular-nums">
          {shiftWhen(entry)}
        </p>
        <p className="text-sm text-neutral-500">
          {entry.departmentName}, unit {entry.unit}, {entry.roleNeeded}
        </p>
        {sickCall && (
          <p className="text-sm text-neutral-500">
            Recorded by {sickCall.recordedByName} on {formatDateTime(sickCall.recordedAt)}
          </p>
        )}
        {sickCall?.note && <p className="text-sm text-neutral-800">Note: “{sickCall.note}”</p>}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
          <Link href={`/admin/shifts/${entry.shiftId}`} className="text-primary-700 hover:underline">
            {sickCall ? "View original shift" : "View shift"}
          </Link>
          {callout && callout.shiftId !== entry.shiftId && (
            <Link href={`/admin/shifts/${callout.shiftId}`} className="text-primary-700 hover:underline">
              View cover shift
            </Link>
          )}
        </p>
      </header>

      {nextSickCall && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-neutral-800">
          <Thermometer className="h-4 w-4 text-amber-800" aria-hidden />
          <span>{nextSickCall.workerName} took this shift, then called in sick too.</span>
          <Link
            href={`/admin/call-history/${nextSickCall.id}`}
            className="font-semibold text-primary-700 hover:text-primary-900"
          >
            See that sick call
          </Link>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Who was contacted</CardTitle>
          {entry.contacts.length > 0 && (
            <p className="mt-1 text-sm text-neutral-500 tabular-nums">{contactSentence(entry.contacts)}</p>
          )}
        </CardHeader>
        <CardContent>
          {entry.contacts.length > 0 ? (
            <ContactTable rows={entry.contacts} />
          ) : (
            <p className="text-sm text-neutral-500">
              {callout
                ? "Nobody has been contacted about this shift."
                : "No callout was posted, so nobody was contacted."}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What was done</CardTitle>
        </CardHeader>
        <CardContent>
          {entry.events.length === 0 ? (
            <p className="text-sm text-neutral-500">No activity recorded.</p>
          ) : (
            <ol className="relative space-y-4 border-l border-neutral-200 pl-5">
              {entry.events.map((event) => (
                <li key={event.id} className="relative">
                  <span
                    className="absolute -left-[26px] top-1 h-3 w-3 rounded-full border-2 border-white bg-primary-200"
                    aria-hidden
                  />
                  <p className="text-sm font-medium text-neutral-800">{activityLabel(event.action)}</p>
                  {event.details && <p className="text-sm text-neutral-600">{event.details}</p>}
                  <p className="mt-0.5 text-xs text-neutral-500 tabular-nums">
                    {event.actorName ?? "Automatic"} · {formatDateTime(event.at)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The shift's date and hours, plus the cover's when it was posted for different ones. */
function shiftWhen({ startsAt, endsAt, callout }: HistoryDetail): string {
  const shift = `${hospitalWeekday(startsAt)}, ${hospitalDateLong(startsAt)}, ${formatShiftRange(startsAt, endsAt)}`;
  const sameHours =
    !callout ||
    (callout.startsAt.getTime() === startsAt.getTime() && callout.endsAt.getTime() === endsAt.getTime());
  return sameHours ? shift : `${shift} (cover: ${formatShiftRange(callout.startsAt, callout.endsAt)})`;
}

function contactSentence(rows: ContactRow[]): string {
  const { contacted, offered, declined, withdrew, noAnswer } = summarizeContacts(rows);
  const answers = [
    `${offered} bid`,
    `${declined} said no`,
    ...(withdrew > 0 ? [`${withdrew} took a bid back`] : []),
    `${noAnswer} didn't answer`,
  ];
  return `${contacted} contacted. ${answers.join(", ")}.`;
}
