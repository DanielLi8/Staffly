"use client";

import { useMemo, useState, useTransition } from "react";
import { hospitalMonthDay, hospitalTime } from "@/lib/timezone";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { declineShift, placeBid, withdrawBid } from "@/app/actions/bids";
import type { BidStatus } from "@/types";
import type { BidAcceptance } from "@/lib/shifts/bid-window";
import { cn } from "@/lib/utils";
import { useRouter } from "next/navigation";

function toDatetimeLocalValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseLocalToIso(local: string): string {
  const t = new Date(local).getTime();
  if (Number.isNaN(t)) throw new Error("Invalid time");
  return new Date(t).toISOString();
}

interface BidFormProps {
  shiftId: string;
  shiftStartsAtIso: string;
  shiftEndsAtIso: string;
  existingBid?: {
    status: BidStatus;
    note?: string | null;
    durationScope?: "FULL" | "PARTIAL";
    partialStartsAt?: Date | string | null;
    partialEndsAt?: Date | string | null;
    straightTimeAgreedAt?: Date | string | null;
  } | null;
  /** This shift would be overtime for them: offer the straight-time agreement. */
  isOvertime?: boolean;
  /** From `bidAcceptance` - the same rule `submitBid` enforces. */
  acceptance: BidAcceptance;
  positionMismatch: boolean;
  /** The worker's decline of this shift (any channel), if they turned it down. */
  decline?: { via: "IN_APP" | "SMS" | "VOICE" | "EMAIL" } | null;
}

const DECLINE_VIA: Record<NonNullable<BidFormProps["decline"]>["via"], string> = {
  IN_APP: "",
  SMS: " by text",
  VOICE: " by phone",
  EMAIL: " by email",
};

const DECLINE_FAILURE: Record<string, string> = {
  SHIFT_NOT_FOUND: "Shift not found.",
  SHIFT_CLOSED: "This shift is no longer open.",
  SHIFT_ENDED: "This shift has already ended.",
  BID_PROCESSED: "Your bid has already been processed.",
};

export function BidForm({
  shiftId,
  shiftStartsAtIso,
  shiftEndsAtIso,
  existingBid,
  acceptance,
  positionMismatch,
  decline,
  isOvertime = false,
}: BidFormProps) {
  const shiftStart = useMemo(() => new Date(shiftStartsAtIso), [shiftStartsAtIso]);
  const shiftEnd = useMemo(() => new Date(shiftEndsAtIso), [shiftEndsAtIso]);

  const [started, setStarted] = useState(!!existingBid);
  const [durationScope, setDurationScope] = useState<"FULL" | "PARTIAL">(
    existingBid?.durationScope === "PARTIAL" ? "PARTIAL" : "FULL"
  );
  const [partialStart, setPartialStart] = useState(() => {
    if (existingBid?.partialStartsAt) {
      return toDatetimeLocalValue(new Date(existingBid.partialStartsAt));
    }
    return toDatetimeLocalValue(shiftStart);
  });
  const [partialEnd, setPartialEnd] = useState(() => {
    if (existingBid?.partialEndsAt) {
      return toDatetimeLocalValue(new Date(existingBid.partialEndsAt));
    }
    return toDatetimeLocalValue(shiftEnd);
  });

  const [note, setNote] = useState(existingBid?.note ?? "");
  const [straightTime, setStraightTime] = useState(Boolean(existingBid?.straightTimeAgreedAt));
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const minLocal = toDatetimeLocalValue(shiftStart);
  const maxLocal = toDatetimeLocalValue(shiftEnd);

  if (!acceptance.open) {
    return (
      <div className="px-4 py-3 bg-neutral-50 border border-neutral-200 rounded-md text-sm text-neutral-500">
        {acceptance.reason === "SHIFT_ENDED"
          ? "This shift has ended and is no longer accepting bids."
          : "This shift is no longer accepting bids."}
      </div>
    );
  }

  if (!existingBid && positionMismatch) {
    return (
      <div className="px-4 py-3 bg-neutral-50 border border-neutral-200 rounded-md text-sm text-neutral-500">
        Your position doesn&apos;t match the role this shift needs.
      </div>
    );
  }

  if (existingBid && existingBid.status !== "PENDING") {
    return (
      <div className="px-4 py-3 bg-neutral-50 border border-neutral-200 rounded-md text-sm text-neutral-600">
        Your bid has been processed. No further action is needed.
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    startTransition(async () => {
      try {
        const result = await placeBid({
          shiftId,
          note: note.trim() || undefined,
          durationScope,
          partialStartsAt:
            durationScope === "PARTIAL" ? parseLocalToIso(partialStart) : undefined,
          partialEndsAt: durationScope === "PARTIAL" ? parseLocalToIso(partialEnd) : undefined,
          agreesToStraightTime: isOvertime && straightTime,
        });
        if (!result.ok) {
          setError(result.error);
          router.refresh();
          return;
        }
        setSuccess("Your bid was submitted. You will be notified if you are selected.");
        setStarted(true);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to submit bid.");
      }
    });
  }

  async function handleWithdraw() {
    setError("");
    startTransition(async () => {
      try {
        const result = await withdrawBid(shiftId);
        if (!result.ok) {
          setError(result.error);
          router.refresh();
          return;
        }
        setNote("");
        setSuccess("Your bid has been withdrawn.");
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to withdraw bid.");
      }
    });
  }

  async function handleDecline() {
    setError("");
    setSuccess("");
    startTransition(async () => {
      try {
        const result = await declineShift(shiftId);
        if (!result.ok) setError(DECLINE_FAILURE[result.reason] ?? "Failed to decline.");
      } catch {
        setError("Failed to decline. Please try again.");
      }
    });
  }

  if (!existingBid && !started) {
    return (
      <div className="space-y-4">
        {error && (
          <div role="alert" className="px-4 py-3 bg-accent-50 border border-accent-200 rounded-md text-sm text-accent-700">
            {error}
          </div>
        )}
        {decline ? (
          <div role="status" className="px-4 py-3 bg-neutral-50 border border-neutral-200 rounded-md text-sm text-neutral-700">
            <p className="font-medium text-neutral-800">You declined this shift{DECLINE_VIA[decline.via]}.</p>
            <p className="mt-0.5 text-neutral-600">
              You won&apos;t be contacted about it again. Changed your mind? You can still bid.
            </p>
          </div>
        ) : (
          <p className="text-sm text-neutral-600 leading-relaxed">
            Ready to bid? You&apos;ll choose whether you want the full posted shift or a portion of it, then add an
            optional note for the staffing coordinator. Can&apos;t take it? Decline and you won&apos;t be contacted
            about it again.
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-3">
          <Button type="button" className="w-full sm:w-auto" onClick={() => setStarted(true)} disabled={isPending}>
            Bid for Shift
          </Button>
          {!decline && (
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={handleDecline}
              loading={isPending}
            >
              Decline
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div role="alert" className="px-4 py-3 bg-accent-50 border border-accent-200 rounded-md text-sm text-accent-700">
          {error}
        </div>
      )}
      {success && (
        <div role="status" className="px-4 py-3 bg-green-50 border border-green-200 rounded-md text-sm text-green-700">
          {success}
        </div>
      )}

      <div>
        <p className="text-sm font-semibold text-neutral-800 mb-3">Step 1: Duration</p>
        <fieldset className="space-y-3">
          <legend className="sr-only">Bid duration</legend>
          <label
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
              durationScope === "FULL" ? "border-primary-300 bg-primary-50/60" : "border-neutral-200 hover:border-neutral-300"
            )}
          >
            <input
              type="radio"
              name="duration"
              className="mt-1"
              checked={durationScope === "FULL"}
              onChange={() => setDurationScope("FULL")}
              disabled={isPending}
            />
            <span>
              <span className="font-medium text-neutral-900">Full shift</span>
              <span className="block text-xs text-neutral-600 mt-0.5">
                {hospitalMonthDay(shiftStart)}, {hospitalTime(shiftStart)} – {hospitalTime(shiftEnd)}
              </span>
            </span>
          </label>
          <label
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
              durationScope === "PARTIAL" ? "border-primary-300 bg-primary-50/60" : "border-neutral-200 hover:border-neutral-300"
            )}
          >
            <input
              type="radio"
              name="duration"
              className="mt-1"
              checked={durationScope === "PARTIAL"}
              onChange={() => setDurationScope("PARTIAL")}
              disabled={isPending}
            />
            <span>
              <span className="font-medium text-neutral-900">Partial shift</span>
              <span className="block text-xs text-neutral-600 mt-0.5">
                Bid for a window inside the posted hours (must stay within the shift times above).
              </span>
            </span>
          </label>
        </fieldset>
      </div>

      {durationScope === "PARTIAL" && (
        <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/50 p-4">
          <p className="text-sm font-semibold text-neutral-800">Your hours</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="partial-start" className="text-xs text-neutral-600">
                Start
              </Label>
              <input
                id="partial-start"
                type="datetime-local"
                min={minLocal}
                max={maxLocal}
                value={partialStart}
                onChange={(e) => setPartialStart(e.target.value)}
                disabled={isPending}
                className="mt-1 w-full rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-base sm:text-sm"
              />
            </div>
            <div>
              <Label htmlFor="partial-end" className="text-xs text-neutral-600">
                End
              </Label>
              <input
                id="partial-end"
                type="datetime-local"
                min={minLocal}
                max={maxLocal}
                value={partialEnd}
                onChange={(e) => setPartialEnd(e.target.value)}
                disabled={isPending}
                className="mt-1 w-full rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-base sm:text-sm"
              />
            </div>
          </div>
        </div>
      )}

      <div>
        <p className="text-sm font-semibold text-neutral-800 mb-2">Step 2: Note (optional)</p>
        <Label htmlFor="bid-note">Message to staffing coordinator</Label>
        <Textarea
          id="bid-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Experience, certifications, or context for your bid…"
          rows={3}
          maxLength={500}
          disabled={isPending}
          className="mt-1"
        />
      </div>

      {isOvertime && (
        <label className="flex items-start gap-3 rounded-lg border border-neutral-200 p-3">
          <input
            type="checkbox"
            checked={straightTime}
            onChange={(e) => setStraightTime(e.target.checked)}
            disabled={isPending}
            aria-describedby="straight-time-hint"
            className="mt-0.5 h-5 w-5 shrink-0 rounded border-neutral-300 text-primary-700 focus-visible:ring-2 focus-visible:ring-primary-500"
          />
          <span>
            <span className="block text-sm font-medium text-neutral-900">
              I agree to work this shift at straight time (optional)
            </span>
            <span id="straight-time-hint" className="block text-xs text-neutral-600 mt-0.5">
              This shift is overtime for you. If you tick this, staffing can pay it at your regular rate instead, and
              your agreement is kept on record. Leave it blank to bid for overtime pay.
            </span>
          </span>
        </label>
      )}

      <div className="flex flex-col sm:flex-row gap-3 pt-1">
        {!existingBid ? (
          <Button type="submit" loading={isPending}>
            Submit bid
          </Button>
        ) : (
          <>
            <Button type="submit" loading={isPending}>
              Update bid
            </Button>
            <Button type="button" variant="outline" onClick={handleWithdraw} disabled={isPending}>
              Withdraw bid
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
