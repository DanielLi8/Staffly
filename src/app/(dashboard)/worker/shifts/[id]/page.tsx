import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, CalendarClock, MapPin, Clock, User, FileText } from "lucide-react";
import { format } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShiftStatusBadge, BidStatusBadge } from "@/components/ui/badge";
import { BidForm } from "@/features/shifts/bid-form";
import { db } from "@/lib/db";
import { getSession, actorFromSession } from "@/lib/auth";
import { shiftListWhere } from "@/lib/authz";
import { bidAcceptance } from "@/lib/shifts/bid-window";
import { positionMatchesRole } from "@/lib/shifts/role-match";
import { formatShiftDate, formatShiftRange } from "@/lib/utils";
import { checkWorkload } from "@/lib/shifts/workload";
import { PayPeriodHours, WorkloadIssues } from "@/features/workload/workload-notice";

export async function generateMetadata({ params }: { params: { id: string } }) {
  const shift = await db.shift.findUnique({ where: { id: params.id }, select: { title: true } });
  return { title: shift ? `${shift.title} – Staffly` : "Shift – Staffly" };
}

export default async function WorkerShiftDetailPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) redirect("/login");

  const [shift, existingBid, worker, decline] = await Promise.all([
    // The worker's READ scope, not the narrower "can bid now" filter: a shift
    // they bid on stays viewable after it is awarded, so they can see the
    // outcome instead of a 404. Whether they can still bid is BidForm's call.
    db.shift.findFirst({
      where: shiftListWhere(actorFromSession(session), { id: params.id }),
      include: {
        createdBy: { select: { name: true } },
        department: { select: { id: true, name: true, code: true } },
        coversSickCall: { select: { workerId: true } },
      },
    }),
    db.shiftBid.findUnique({
      where: {
        shiftId_workerId: {
          shiftId: params.id,
          workerId: session.user.id,
        },
      },
      select: {
        status: true,
        note: true,
        createdAt: true,
        durationScope: true,
        partialStartsAt: true,
        partialEndsAt: true,
        straightTimeAgreedAt: true,
        awardedPayType: true,
      },
    }),
    db.user.findUnique({ where: { id: session.user.id }, select: { position: true } }),
    db.shiftDecline.findUnique({
      where: { shiftId_userId: { shiftId: params.id, userId: session.user.id } },
      select: { source: true },
    }),
  ]);

  if (!shift) notFound();

  const acceptance = bidAcceptance(shift);
  const positionMismatch = !positionMatchesRole(worker?.position, shift.roleNeeded);
  // The cover for this worker's own sick call: submitBid refuses their bid.
  const coversOwnSickCall = shift.coversSickCall?.workerId === session.user.id;
  // What taking this shift would do to their rest and hours - the same check
  // the admin sees when awarding it.
  const workload =
    acceptance.open && !positionMismatch && !coversOwnSickCall
      ? await checkWorkload(db, shift, { userId: session.user.id, position: worker?.position ?? null }, "AWARD")
      : null;

  return (
    <div className="max-w-3xl space-y-6">
      <Link
        href="/worker/shifts"
        className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-primary-700 transition-colors"
      >
        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        Back to Open Shifts
      </Link>

      <div>
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="page-title">{shift.title}</h1>
          <ShiftStatusBadge status={shift.status} />
        </div>
        <p className="text-sm text-neutral-500 mt-1">
          Unit {shift.unit}, {shift.department.name} ({shift.department.code})
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Shift Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <InfoRow icon={CalendarClock} label="Date">
            {formatShiftDate(shift.startsAt)}
          </InfoRow>
          <InfoRow icon={Clock} label="Hours">
            {formatShiftRange(shift.startsAt, shift.endsAt)}
          </InfoRow>
          <InfoRow icon={MapPin} label="Location">
            {shift.location}
          </InfoRow>
          <InfoRow icon={User} label="Role needed">
            {shift.roleNeeded}
          </InfoRow>
          {shift.notes && (
            <InfoRow icon={FileText} label="Notes">
              {shift.notes}
            </InfoRow>
          )}
          {acceptance.open && (
            <div className="pt-2 border-t border-neutral-100 text-xs text-neutral-500">
              Open for bids until the shift is filled, even after it starts.
            </div>
          )}
        </CardContent>
      </Card>

      {existingBid && (
        <div className="flex items-center gap-3 px-5 py-4 bg-neutral-50 border border-neutral-200 rounded-lg">
          <div className="flex-1 space-y-1">
            <p className="text-sm font-medium text-neutral-800">Your bid</p>
            <p className="text-xs text-neutral-600">
              {existingBid.durationScope === "PARTIAL" &&
              existingBid.partialStartsAt &&
              existingBid.partialEndsAt ? (
                <>
                  Partial: {format(existingBid.partialStartsAt, "MMM d, h:mm a")} –{" "}
                  {format(existingBid.partialEndsAt, "h:mm a")}
                </>
              ) : (
                <>Full posted shift</>
              )}
            </p>
            {existingBid.status === "SELECTED" && existingBid.awardedPayType ? (
              <p className="text-xs text-neutral-600">
                {existingBid.awardedPayType === "OVERTIME" ? "Paid as overtime" : "Paid at straight time"}
              </p>
            ) : (
              existingBid.straightTimeAgreedAt && (
                <p className="text-xs text-neutral-600">You agreed to work this at straight time</p>
              )
            )}
            {existingBid.note && (
              <p className="text-xs text-neutral-500 italic">&ldquo;{existingBid.note}&rdquo;</p>
            )}
          </div>
          <BidStatusBadge status={existingBid.status} />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {!acceptance.open || coversOwnSickCall
              ? "Bidding closed"
              : existingBid
                ? "Update your bid"
                : "Bid on this shift"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {workload && (
            <div
              className={
                workload.blocks.length + workload.warnings.length > 0
                  ? "mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3"
                  : "mb-4"
              }
            >
              <PayPeriodHours
                check={workload}
                prefix="If you get this shift, your pay period"
                className={workload.blocks.length + workload.warnings.length > 0 ? "text-neutral-700" : undefined}
              />
              <WorkloadIssues blocks={workload.blocks} warnings={workload.warnings} className="mt-1.5" />
            </div>
          )}
          {coversOwnSickCall ? (
            <div className="px-4 py-3 bg-neutral-50 border border-neutral-200 rounded-md text-sm text-neutral-600">
              This shift covers your sick call, so you can&apos;t bid on it.
            </div>
          ) : (
            <BidForm
              shiftId={shift.id}
              shiftStartsAtIso={shift.startsAt.toISOString()}
              shiftEndsAtIso={shift.endsAt.toISOString()}
              existingBid={existingBid}
              acceptance={acceptance}
              positionMismatch={positionMismatch}
              isOvertime={workload?.payType.payType === "OVERTIME"}
              decline={decline ? { via: decline.source } : null}
            />
          )}
        </CardContent>
      </Card>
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
        <p className="text-neutral-800">{children}</p>
      </div>
    </div>
  );
}
