"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Thermometer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { openSickCallCover, leaveSickCallUncovered } from "@/app/actions/sick-call";

export interface SickCallCardData {
  id: string;
  status: "PENDING" | "COVER_POSTED" | "LEFT_UNCOVERED";
  workerName: string;
  recordedByName: string;
  /** Pre-formatted on the server in hospital time. */
  recordedAtLabel: string;
  note: string | null;
  decidedByName: string | null;
  decidedAtLabel: string | null;
  coverShiftId: string | null;
  /** The hours a cover callout would be posted for, or null when it's too late. */
  coverWindowLabel: string | null;
}

/**
 * The sick call on a SICK_CALL shift: who called in, and the admin's cover
 * decision. While PENDING it offers "Post cover callout" / "Leave uncovered";
 * afterwards it shows what was decided and links to the cover shift.
 */
export function SickCallCard({ data, canDecide = true }: { data: SickCallCardData; canDecide?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [acting, setActing] = useState<"cover" | "leave" | null>(null);
  const router = useRouter();

  function postCover() {
    setError(null);
    setActing("cover");
    startTransition(async () => {
      try {
        const result = await openSickCallCover({ sickCallId: data.id });
        if (result.ok) {
          router.push(`/admin/shifts/${result.coverShiftId}`);
          return;
        }
        setError(result.error);
        router.refresh();
      } catch {
        setError("Couldn't post the cover callout. Try again.");
      }
    });
  }

  function leaveUncovered() {
    setError(null);
    setActing("leave");
    startTransition(async () => {
      try {
        const result = await leaveSickCallUncovered({ sickCallId: data.id });
        if (!result.ok) setError(result.error);
        router.refresh();
      } catch {
        setError("Couldn't save that. Try again.");
      }
    });
  }

  return (
    <section
      aria-labelledby="sick-call-heading"
      className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-white text-amber-800 border border-amber-200">
          <Thermometer className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="sick-call-heading" className="text-base font-semibold text-neutral-900">
            {data.workerName} called in sick
          </h2>
          <p className="text-sm text-neutral-700">
            Recorded by {data.recordedByName} on {data.recordedAtLabel}
          </p>
          {data.note && <p className="mt-1 text-sm text-neutral-800">“{data.note}”</p>}
        </div>
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 bg-accent-50 border border-accent-200 rounded-lg text-sm text-accent-700">
          {error}
        </div>
      )}

      {data.status === "PENDING" && !canDecide && (
        <p className="text-sm text-neutral-800">A staffing scheduler decides whether to post cover.</p>
      )}

      {data.status === "PENDING" && canDecide && (
        <div className="rounded-lg border border-amber-200 bg-white p-4 space-y-3">
          <p className="text-sm font-semibold text-neutral-900">Does this shift need cover?</p>
          {data.coverWindowLabel ? (
            <p className="text-sm text-neutral-700">
              A cover callout goes out for <span className="font-medium text-neutral-900">{data.coverWindowLabel}</span>{" "}
              through the usual tiers. {data.workerName} won&apos;t be contacted.
            </p>
          ) : (
            <p className="text-sm text-neutral-700">This shift ends too soon to post a cover callout.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {data.coverWindowLabel && (
              <Button onClick={postCover} loading={isPending && acting === "cover"} disabled={isPending}>
                Post cover callout
              </Button>
            )}
            <Button
              variant="outline"
              onClick={leaveUncovered}
              loading={isPending && acting === "leave"}
              disabled={isPending}
            >
              Leave uncovered
            </Button>
          </div>
        </div>
      )}

      {data.status === "COVER_POSTED" && (
        <p className="text-sm text-neutral-800">
          Cover callout posted by {data.decidedByName} on {data.decidedAtLabel}.{" "}
          {data.coverShiftId && (
            <Link
              href={`/admin/shifts/${data.coverShiftId}`}
              className="font-semibold text-primary-700 hover:underline"
            >
              View cover callout
            </Link>
          )}
        </p>
      )}

      {data.status === "LEFT_UNCOVERED" && (
        <p className="text-sm text-neutral-800">
          Left uncovered by {data.decidedByName} on {data.decidedAtLabel}. No callout was posted.
        </p>
      )}
    </section>
  );
}
