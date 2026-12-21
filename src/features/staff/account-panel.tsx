"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useModalPanel } from "@/lib/use-modal-panel";
import { formatShiftRange } from "@/lib/utils";
import { hospitalDateLong, hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";
import {
  DEACTIVATION_REASONS,
  splitUpcomingShifts,
  type StaffStatus,
  type UpcomingShift,
} from "@/lib/staff/accounts";
import {
  createStaffInvite,
  deactivateStaffMember,
  reactivateStaffMember,
  type DeactivateStaffResult,
  type InviteLink,
} from "@/app/actions/staff";
import { InviteLinkBox } from "./invite-link";
import { StaffStatusPill } from "./staff-status-pill";

export interface AccountPanelProps {
  userId: string;
  name: string;
  status: StaffStatus;
  deactivatedAt: Date | null;
  deactivationReason: string | null;
  /** Their set-password link (PENDING only): when it expires, null when none was issued. */
  invite: { expiresAt: Date; expired: boolean } | null;
  /** Their assigned shifts that haven't ended. */
  upcomingShifts: UpcomingShift[];
  bidCount: number;
  assignedCount: number;
}

type Deactivated = Extract<DeactivateStaffResult, { ok: true }>;

/** "Mon, Dec 21, 7:00 AM – 7:00 PM" linking to the shift, its department underneath. Sits on tinted fills. */
function ShiftList({ shifts }: { shifts: UpcomingShift[] }) {
  return (
    <ul className="max-h-48 space-y-2 overflow-y-auto">
      {shifts.map((s) => (
        <li key={s.id} className="text-sm">
          <Link
            href={`/admin/shifts/${s.id}`}
            className="rounded-sm font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            {hospitalWeekday(s.startsAt)}, {hospitalMonthDay(s.startsAt)}, {formatShiftRange(s.startsAt, s.endsAt)}
          </Link>
          <span className="block text-xs text-neutral-600">{s.departmentName}</span>
        </li>
      ))}
    </ul>
  );
}

function DeactivateDialog({
  userId,
  name,
  upcomingShifts,
  onClose,
  onDone,
}: {
  userId: string;
  name: string;
  upcomingShifts: UpcomingShift[];
  onClose: () => void;
  onDone: (result: Deactivated) => void;
}) {
  const panelRef = useModalPanel<HTMLDivElement>(onClose);
  const [reason, setReason] = useState<string>(DEACTIVATION_REASONS[0]);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  // Rendered only after a click, so reading the clock here can't mismatch hydration.
  const [{ toReopen, underWay }] = useState(() => splitUpcomingShifts(upcomingShifts, new Date()));

  function confirm() {
    setError("");
    startTransition(async () => {
      try {
        const result = await deactivateStaffMember({ userId, reason });
        if (result.ok) onDone(result);
        else if (result.reason === "ALREADY_DEACTIVATED") onClose();
        else if (result.reason === "NOT_FOUND") setError("This staff member no longer exists.");
        else setError("Pick a reason.");
      } catch {
        setError("Couldn't deactivate. Check your connection and try again.");
      }
    });
  }

  return (
    <div
      className="!m-0 fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="deactivate-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col rounded-xl bg-white shadow-xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-5 py-4">
          <h2 id="deactivate-title" className="section-title">
            Deactivate {name}?
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 -mt-1 inline-flex h-10 w-10 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <Label htmlFor="deactivate-reason">Reason</Label>
            <Select id="deactivate-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              {DEACTIVATION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>
          {toReopen.length > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm font-medium text-amber-900">
                {toReopen.length === 1
                  ? "Their upcoming shift reopens for bidding"
                  : `Their ${toReopen.length} upcoming shifts reopen for bidding`}
              </p>
              <ShiftList shifts={toReopen} />
              <p className="text-xs text-amber-900">
                {toReopen.length === 1 ? "It moves" : "They move"} to your open-shift queue. No texts or calls go out
                for {toReopen.length === 1 ? "it" : "them"} automatically.
              </p>
            </div>
          )}
          {underWay.length > 0 && (
            <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
              <p className="text-sm font-medium text-neutral-800">Already under way, so it stays theirs</p>
              <ShiftList shifts={underWay} />
            </div>
          )}
          <p className="text-sm text-neutral-600">
            From now on they can&apos;t sign in, aren&apos;t called out, can&apos;t bid by app, text or phone, and
            aren&apos;t offered for swaps. Their pending bids are withdrawn and open swap requests cancelled. Their
            history stays, and you can reactivate them.
          </p>
          {error && (
            <p role="alert" className="text-sm text-accent">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 rounded-b-xl border-t border-neutral-100 bg-neutral-50 px-5 py-3">
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirm} loading={pending}>
            Deactivate
          </Button>
        </div>
      </div>
    </div>
  );
}

/** What deactivation just did, shown until the admin leaves the page. */
function DeactivatedSummary({ result }: { result: Deactivated }) {
  const done = [
    result.bidsWithdrawn > 0 &&
      `${result.bidsWithdrawn} pending ${result.bidsWithdrawn === 1 ? "bid" : "bids"} withdrawn`,
    result.swapRequestsCancelled > 0 &&
      `${result.swapRequestsCancelled} swap ${result.swapRequestsCancelled === 1 ? "request" : "requests"} cancelled`,
  ].filter(Boolean);
  return (
    <div role="status" className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
      <p className="flex items-start gap-1.5 text-sm font-medium text-emerald-800">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Deactivated{done.length > 0 ? `. ${done.join(", ")}.` : "."}
      </p>
      {result.reopened.length > 0 && (
        <>
          <p className="text-sm text-neutral-700">
            {result.reopened.length === 1 ? "This shift is" : `These ${result.reopened.length} shifts are`} open for
            bidding again:
          </p>
          <ShiftList shifts={result.reopened} />
        </>
      )}
    </div>
  );
}

function InviteStatus({
  userId,
  name,
  current,
}: {
  userId: string;
  name: string;
  current: AccountPanelProps["invite"];
}) {
  const router = useRouter();
  const [invite, setInvite] = useState<InviteLink | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function create() {
    setError("");
    startTransition(async () => {
      try {
        const result = await createStaffInvite(userId);
        if (result.ok) {
          setInvite(result.invite);
          router.refresh();
        } else if (result.reason === "HAS_PASSWORD") {
          setError("They just set their password, so they don't need a link.");
          router.refresh();
        } else {
          setError("This account can't get a link right now. Reload the page.");
        }
      } catch {
        setError("Couldn't make a link. Check your connection and try again.");
      }
    });
  }

  const live = current !== null && !current.expired;
  return (
    <div className="space-y-3">
      <p className="text-sm text-neutral-600">
        They haven&apos;t set a password yet, so they can&apos;t sign in.
        {!invite &&
          (current === null
            ? " They have no set-password link."
            : current.expired
              ? ` Their set-password link expired ${hospitalDateLong(current.expiresAt)}.`
              : ` Their set-password link works until ${hospitalDateLong(current.expiresAt)}.`)}
      </p>
      {invite ? (
        <InviteLinkBox url={invite.url} expiresAt={invite.expiresAt} emailed={invite.emailed} name={name} />
      ) : (
        <>
          <Button variant="outline" className="w-full" onClick={create} loading={pending}>
            {live ? "Make a new set-password link" : "Make a set-password link"}
          </Button>
          {live && <p className="text-xs text-neutral-500">A new link replaces the old one, which stops working.</p>}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-accent">
          {error}
        </p>
      )}
    </div>
  );
}

/** The person page's Account card: status, set-password link, a little activity, Deactivate / Reactivate. */
export function AccountPanel(props: AccountPanelProps) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deactivated, setDeactivated] = useState<Deactivated | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function reactivate() {
    setError("");
    startTransition(async () => {
      try {
        const result = await reactivateStaffMember(props.userId);
        if (!result.ok && result.reason === "NOT_FOUND") {
          setError("This staff member no longer exists.");
          return;
        }
        setDeactivated(null);
        router.refresh();
      } catch {
        setError("Couldn't reactivate. Check your connection and try again.");
      }
    });
  }

  return (
    <section aria-labelledby="account-heading" className="card-base space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="account-heading" className="section-title">
          Account
        </h2>
        <StaffStatusPill status={props.status} />
      </div>

      {props.status === "PENDING" && <InviteStatus userId={props.userId} name={props.name} current={props.invite} />}
      {props.status === "DEACTIVATED" && props.deactivatedAt && !deactivated && (
        <p className="text-sm text-neutral-600">
          Deactivated {hospitalDateLong(props.deactivatedAt)}
          {props.deactivationReason ? ` · ${props.deactivationReason}` : ""}.
        </p>
      )}
      {deactivated && <DeactivatedSummary result={deactivated} />}

      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-neutral-50 px-3 py-2">
          <dt className="text-xs text-neutral-600">Bids</dt>
          <dd className="text-lg font-semibold tabular-nums text-neutral-900">{props.bidCount}</dd>
        </div>
        <div className="rounded-lg bg-neutral-50 px-3 py-2">
          <dt className="text-xs text-neutral-600">Shifts assigned</dt>
          <dd className="text-lg font-semibold tabular-nums text-neutral-900">{props.assignedCount}</dd>
        </div>
      </dl>

      {props.status === "DEACTIVATED" ? (
        <Button variant="outline" className="w-full" onClick={reactivate} loading={pending}>
          Reactivate
        </Button>
      ) : (
        <Button
          variant="outline"
          className="w-full border-accent-200 text-accent hover:bg-accent-50"
          onClick={() => setDialogOpen(true)}
        >
          Deactivate…
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-accent">
          {error}
        </p>
      )}

      {dialogOpen && (
        <DeactivateDialog
          userId={props.userId}
          name={props.name}
          upcomingShifts={props.upcomingShifts}
          onClose={() => setDialogOpen(false)}
          onDone={(result) => {
            setDialogOpen(false);
            setDeactivated(result);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
