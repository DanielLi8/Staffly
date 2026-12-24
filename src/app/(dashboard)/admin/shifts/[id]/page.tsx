import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, CalendarClock, MapPin, Clock, User, FileText, Thermometer } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShiftStatusBadge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { BidderList } from "@/features/shifts/bidder-list";
import { FillDashboardPanel } from "@/features/callout/fill-dashboard";
import { db } from "@/lib/db";
import { actorFromSession, getSession } from "@/lib/auth";
import { canManageShifts, shiftListWhere } from "@/lib/authz";
import { AddStaffPanel } from "@/features/callout/add-staff-panel";
import { listHandPickCandidates } from "@/lib/callout/hand-pick";
import { loadFillDashboard } from "@/lib/callout/dashboard";
import { formatShiftDate, formatDateTime, formatShiftRange } from "@/lib/utils";
import { hospitalDateTime, hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";
import { CancelShiftButton } from "./cancel-shift-button";
import { EditShiftTimeForm } from "./edit-shift-time-form";
import { canCancelShift } from "@/lib/shift-status";
import { activityLabel } from "@/lib/shifts/activity-label";
import { LiveRefresh } from "@/features/live/live-refresh";
import { formatLiveTopic, LIVE_POLL_INTERVAL_MS, type LiveTopic } from "@/lib/live/topics";
import { liveRevision } from "@/lib/live/revision";
import { RecordCallButton } from "@/features/phone-calls/record-call-button";
import { RecordSickCallButton } from "@/features/sick-call/record-sick-call-button";
import { SickCallCard, type SickCallCardData } from "@/features/sick-call/sick-call-card";
import { coverShiftWindow, sickCallBlockReason } from "@/lib/sick-call/rules";

export async function generateMetadata({ params }: { params: { id: string } }) {
  const shift = await db.shift.findUnique({ where: { id: params.id }, select: { title: true } });
  return { title: shift ? `${shift.title} – Staffly` : "Shift – Staffly" };
}

export default async function AdminShiftDetailPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");
  const actor = actorFromSession(session);

  // Read the revision BEFORE the data: a change landing mid-render then shows
  // up as a revision mismatch on the first live check (one extra refresh)
  // instead of being missed.
  const liveTopic: LiveTopic = { kind: "admin-shift", shiftId: params.id };
  const initialRevision = await liveRevision(liveTopic);

  // Running the callout, awarding a bid and sick calls stay with the schedulers.
  const runsCallout = actor.role === "ADMIN";

  const shift = await db.shift.findFirst({
    where: shiftListWhere(actor, { id: params.id }),
    include: {
      department: { select: { id: true, name: true, code: true, iconKey: true, wing: true } },
      createdBy: { select: { id: true, name: true, email: true } },
      assignedWorker: {
        select: { id: true, name: true, email: true, image: true, department: true, position: true },
      },
      activities: {
        orderBy: { createdAt: "asc" },
        include: { actor: { select: { id: true, name: true } } },
      },
      sickCall: {
        include: {
          worker: { select: { name: true } },
          recordedBy: { select: { name: true } },
          decidedBy: { select: { name: true } },
        },
      },
      coversHoursOf: { select: { id: true, assignedWorker: { select: { name: true } } } },
      hoursCoveredBy: {
        where: { status: { not: "CANCELLED" } },
        orderBy: { startsAt: "asc" },
        select: { id: true, startsAt: true, endsAt: true },
      },
      coversSickCall: { select: { shiftId: true, worker: { select: { name: true } } } },
    },
  });

  if (!shift) notFound();

  // The live fill dashboard: cascade state, delivery tracking, and the
  // seniority-ranked bidder list with overtime projections.
  const dashboard = await loadFillDashboard(shift.id);
  if (!dashboard) notFound();

  const shiftOpen = shift.status === "OPEN";
  const now = new Date();
  const canHandPick = runsCallout && dashboard.bidding.open;
  const handPickCandidates = canHandPick ? await listHandPickCandidates(shift.id, now) : [];
  const canRecordSickCall = runsCallout && sickCallBlockReason(shift, now) === null;
  const sickCallCard = shift.sickCall ? sickCallCardData(shift, shift.sickCall, now) : null;

  return (
    <LiveRefresh
      topic={formatLiveTopic(liveTopic)}
      initialRevision={initialRevision}
      intervalMs={LIVE_POLL_INTERVAL_MS["admin-shift"]}
    >
      <div className="space-y-6">
        <Link
          href="/admin/shifts"
          className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-primary-700 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          Back to Shifts
        </Link>

        {/* Shift header */}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="page-title">{shift.title}</h1>
              <ShiftStatusBadge status={shift.status} />
            </div>
            <p className="text-sm text-neutral-500 mt-1">
              Unit {shift.unit}, {shift.department.name}
            </p>
            <p className="text-sm text-neutral-500">Posted by {shift.createdBy.name}</p>
          </div>
          <div className="shrink-0 flex flex-wrap items-start justify-end gap-2">
            {runsCallout && (
              <RecordCallButton
                variant="outline"
                shift={{ id: shift.id, label: `${shift.department.name}, ${shiftWhenLabel(shift.startsAt, shift.endsAt)}` }}
              />
            )}
            {canRecordSickCall && shift.assignedWorker && (
              <RecordSickCallButton
                shiftId={shift.id}
                version={shift.version}
                workerName={shift.assignedWorker.name}
                shiftLabel={shiftWhenLabel(shift.startsAt, shift.endsAt)}
              />
            )}
            <CancelShiftButton
              shiftId={shift.id}
              version={shift.version}
              cancellable={canCancelShift(shift.status)}
            />
          </div>
        </div>

        {sickCallCard && <SickCallCard data={sickCallCard} canDecide={runsCallout} />}

        {shift.coversSickCall && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-neutral-800">
            <Thermometer className="h-4 w-4 text-amber-800" aria-hidden="true" />
            <span>Covering {shift.coversSickCall.worker.name}&apos;s sick call.</span>
            <Link
              href={`/admin/shifts/${shift.coversSickCall.shiftId}`}
              className="font-semibold text-primary-700 hover:text-primary-900"
            >
              View original shift
            </Link>
          </div>
        )}

        {shift.coversHoursOf && (
          <ShiftLinkNote href={`/admin/shifts/${shift.coversHoursOf.id}`} link="View original shift">
            Covering hours taken off {shift.coversHoursOf.assignedWorker?.name ?? "another"}&apos;s shift.
          </ShiftLinkNote>
        )}
        {shift.hoursCoveredBy.map((cover) => (
          <ShiftLinkNote key={cover.id} href={`/admin/shifts/${cover.id}`} link="View that shift">
            {formatShiftRange(cover.startsAt, cover.endsAt)} was posted as a new shift.
          </ShiftLinkNote>
        ))}

        {/* Workbench: the callout and its bidders on the left, where the award
            happens; the shift's facts stay in view on the right (first on phones). */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 space-y-6 min-w-0">
            {/* Assigned worker (if any) */}
            {shift.assignedWorker && (
              <Card className="border-green-200 bg-green-50">
                <CardContent className="pt-4 flex items-center gap-3">
                  <Avatar name={shift.assignedWorker.name} src={shift.assignedWorker.image} />
                  <div>
                    <p className="text-sm font-semibold text-green-800">Assigned to</p>
                    <p className="text-base font-bold text-green-900">{shift.assignedWorker.name}</p>
                    <p className="text-xs text-green-700">
                      {shift.assignedWorker.position}, {shift.assignedWorker.department}
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Only a shift that is or was out on callout has a cascade to show; a
                rostered or sick-call shift would just get an empty box. */}
            {(dashboard.campaign || shiftOpen) && <FillDashboardPanel data={dashboard} canControl={runsCallout} />}

            {canHandPick && <AddStaffPanel shiftId={shift.id} candidates={handPickCandidates} />}

            {/* Bidder list */}
            <Card>
              <CardHeader>
                <CardTitle>Bidders ({dashboard.bidders.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <BidderList
                  shiftId={shift.id}
                  bidders={dashboard.bidders}
                  shiftOpen={shiftOpen && runsCallout}
                />
              </CardContent>
            </Card>

            {/* Activity log */}
            <Card>
              <CardHeader>
                <CardTitle>Activity log</CardTitle>
              </CardHeader>
              <CardContent>
                {shift.activities.length === 0 ? (
                  <p className="text-sm text-neutral-500">No activity recorded.</p>
                ) : (
                  <ol className="relative border-l border-neutral-200 space-y-4 pl-5">
                    {shift.activities.map((activity) => (
                      <li key={activity.id} className="relative">
                        <span className="absolute -left-[21px] w-3 h-3 rounded-full bg-primary-200 border-2 border-white" aria-hidden="true" />
                        <p className="text-sm font-medium text-neutral-800">
                          {activityLabel(activity.action)}
                        </p>
                        {activity.details && (
                          <p className="text-xs text-neutral-500">{activity.details}</p>
                        )}
                        <p className="text-xs text-neutral-500 mt-0.5">
                          {activity.actor.name} · {formatDateTime(activity.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <aside className="order-first lg:order-none lg:sticky lg:top-24 space-y-4 min-w-0">
            <Card>
              <CardHeader>
                <CardTitle>Shift details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <InfoRow icon={CalendarClock} label="Date">
                  {formatShiftDate(shift.startsAt)}
                </InfoRow>
                <InfoRow icon={Clock} label="Hours">
                  {/* Same statuses editShiftTime accepts: no pencil on a shift the
                      server would refuse to change. */}
                  {canCancelShift(shift.status) ? (
                    <EditShiftTimeForm
                      shiftId={shift.id}
                      startsAt={shift.startsAt}
                      endsAt={shift.endsAt}
                      version={shift.version}
                      workerName={shift.assignedWorker?.name ?? null}
                    />
                  ) : (
                    formatShiftRange(shift.startsAt, shift.endsAt)
                  )}
                </InfoRow>
                <InfoRow icon={MapPin} label="Location">
                  {shift.location}
                </InfoRow>
                <InfoRow icon={User} label="Role">
                  {shift.roleNeeded}
                </InfoRow>
                {shift.notes && (
                  <InfoRow icon={FileText} label="Notes">
                    {shift.notes}
                  </InfoRow>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </LiveRefresh>
  );
}

/** How this shift is tied to another one. */
function ShiftLinkNote({ href, link, children }: { href: string; link: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-800">
      <Clock className="h-4 w-4 text-neutral-500" aria-hidden="true" />
      <span>{children}</span>
      <Link href={href} className="font-semibold text-primary-700 hover:text-primary-900">
        {link}
      </Link>
    </div>
  );
}

function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: React.ElementType;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="w-4 h-4 text-neutral-400 mt-0.5 flex-shrink-0" aria-hidden="true" />
      <div>
        <p className="text-xs text-neutral-500">{label}</p>
        <div className="text-neutral-800">{children}</div>
      </div>
    </div>
  );
}

function sickCallCardData(
  shift: { startsAt: Date; endsAt: Date },
  sickCall: {
    id: string;
    status: SickCallCardData["status"];
    note: string | null;
    createdAt: Date;
    decidedAt: Date | null;
    coverShiftId: string | null;
    worker: { name: string };
    recordedBy: { name: string };
    decidedBy: { name: string } | null;
  },
  now: Date
): SickCallCardData {
  const cover = coverShiftWindow(shift, now);
  return {
    id: sickCall.id,
    status: sickCall.status,
    workerName: sickCall.worker.name,
    recordedByName: sickCall.recordedBy.name,
    recordedAtLabel: hospitalDateTime(sickCall.createdAt),
    note: sickCall.note,
    decidedByName: sickCall.decidedBy?.name ?? null,
    decidedAtLabel: sickCall.decidedAt ? hospitalDateTime(sickCall.decidedAt) : null,
    coverShiftId: sickCall.coverShiftId,
    coverWindowLabel: cover ? shiftWhenLabel(cover.startsAt, cover.endsAt) : null,
  };
}

/** "Mon, Dec 21, 7:00 AM – 7:00 PM". */
function shiftWhenLabel(startsAt: Date, endsAt: Date): string {
  return `${hospitalWeekday(startsAt)}, ${hospitalMonthDay(startsAt)}, ${formatShiftRange(startsAt, endsAt)}`;
}
