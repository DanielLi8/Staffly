"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { recordSickCall } from "@/app/actions/sick-call";
import { useModalPanel } from "@/lib/use-modal-panel";
import { SICK_CALL_NOTE_MAX } from "@/lib/sick-call/rules";

/**
 * "Record sick call" for an assigned shift: opens a side panel to confirm who
 * is off and add an optional note. Recording only takes the worker off the
 * shift; the page then shows the cover decision (`SickCallCard`).
 *
 * `version` is the `Shift.version` the page rendered, so a sick call recorded
 * over another admin's newer change is refused with who made it.
 */
export function RecordSickCallButton({
  shiftId,
  version,
  workerName,
  shiftLabel,
}: {
  shiftId: string;
  version: number;
  workerName: string;
  shiftLabel: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Record sick call
      </Button>
      {open && (
        <RecordSickCallPanel
          shiftId={shiftId}
          version={version}
          workerName={workerName}
          shiftLabel={shiftLabel}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function RecordSickCallPanel({
  shiftId,
  version,
  workerName,
  shiftLabel,
  onClose,
}: {
  shiftId: string;
  version: number;
  workerName: string;
  shiftLabel: string;
  onClose: () => void;
}) {
  const panelRef = useModalPanel<HTMLDivElement>(onClose);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const result = await recordSickCall({ shiftId, expectedVersion: version, note });
        if (!result.ok) {
          setError(result.error);
          router.refresh();
          return;
        }
        onClose();
        router.refresh();
      } catch {
        setError("Couldn't record the sick call. Try again.");
      }
    });
  }

  return (
    // z-50 above the sticky header (z-40), like ShiftSwapPanel.
    <div className="fixed inset-0 z-50 !m-0 flex items-stretch justify-end">
      <div className="absolute inset-0 bg-neutral-900/40" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-sick-call-title"
        tabIndex={-1}
        className="relative w-full sm:w-[420px] bg-white shadow-xl flex flex-col h-full focus:outline-none"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200">
          <h2 id="record-sick-call-title" className="text-lg font-semibold text-primary-900">
            Record sick call
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-1 flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {error && (
              <div role="alert" className="px-3 py-2 bg-accent-50 border border-accent-200 rounded-lg text-sm text-accent-700">
                {error}
              </div>
            )}

            <dl className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 space-y-2 text-sm">
              <div>
                <dt className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">Calling in sick</dt>
                <dd className="font-semibold text-neutral-900">{workerName}</dd>
              </div>
              <div>
                <dt className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">Shift</dt>
                <dd className="text-neutral-800">{shiftLabel}</dd>
              </div>
            </dl>

            <div>
              <Label htmlFor="sick-call-note">Note (optional)</Label>
              <Textarea
                id="sick-call-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={SICK_CALL_NOTE_MAX}
                placeholder="e.g. Called at 05:40, back on Thursday"
              />
            </div>

            <p className="text-sm text-neutral-600">
              {workerName} comes off this shift and is notified in the app. You&apos;ll decide next whether to post a
              cover callout.
            </p>
          </div>

          <div className="flex justify-end gap-2 border-t border-neutral-200 px-5 py-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={isPending}>
              Record sick call
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
