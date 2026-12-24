"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { editShiftTime } from "@/app/actions/shifts";
import { postUncoveredHours } from "@/app/actions/uncovered-hours";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import type { WorkloadIssue } from "@/lib/schedule-rules";
import { formatShiftRange } from "@/lib/utils";
import { combineDateAndTime, formatDateInput, formatTimeInput } from "@/lib/shifts/time";
import { TIME_EDIT_NOTE_MAX, TIME_EDIT_REASONS, type Hours } from "@/lib/shifts/time-edit";
import { SHIFT_TIME_MESSAGES, type ShiftFieldErrors } from "@/lib/shifts/validation";

const UNREADABLE_TIME = "Enter a time like 7:00 AM";
const TRY_AGAIN = "Couldn't save that. Try again.";

interface EditShiftTimeFormProps {
  shiftId: string;
  startsAt: Date;
  endsAt: Date;
  /** `Shift.version` as rendered; captured when editing starts. */
  version: number;
  /** Who is on the shift, if anyone: they are told, and a reason is asked for. */
  workerName: string | null;
}

/** The shift's hours, with a pencil that opens the editor. */
export function EditShiftTimeForm(props: EditShiftTimeFormProps) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [uncovered, setUncovered] = useState<Hours[]>([]);
  const [staleNotice, setStaleNotice] = useState("");

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span>{formatShiftRange(props.startsAt, props.endsAt)}</span>
        <button
          type="button"
          onClick={() => {
            setStaleNotice("");
            setEditing(true);
          }}
          className="text-neutral-500 hover:text-primary-700 transition-colors"
          aria-label="Edit shift hours"
        >
          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
      {staleNotice && (
        <p role="alert" className="text-xs text-accent">
          {staleNotice}
        </p>
      )}
      {editing && (
        <EditDialog
          {...props}
          onClose={() => setEditing(false)}
          onSaved={(left) => {
            setEditing(false);
            setUncovered(left);
            router.refresh();
          }}
          onStale={(reason) => {
            // The shift changed underneath (or can no longer be edited): close
            // on the fresh state, with the reason.
            setEditing(false);
            setStaleNotice(reason);
            router.refresh();
          }}
        />
      )}
      {uncovered.length > 0 && (
        <UncoveredDialog
          shiftId={props.shiftId}
          workerName={props.workerName}
          hours={uncovered}
          onPosted={(posted) => {
            setUncovered((left) => left.filter((h) => h !== posted));
            router.refresh();
          }}
          onClose={() => setUncovered([])}
        />
      )}
    </div>
  );
}

function EditDialog({
  shiftId,
  startsAt,
  endsAt,
  version,
  workerName,
  onClose,
  onSaved,
  onStale,
}: EditShiftTimeFormProps & {
  onClose: () => void;
  onSaved: (uncovered: Hours[]) => void;
  onStale: (reason: string) => void;
}) {
  // Pinned when the editor opens, NOT read live from props: a live refresh
  // carrying another admin's edit must make this save fail as stale rather
  // than quietly adopt the new version and overwrite that edit.
  const [editVersion] = useState(version);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [errors, setErrors] = useState<ShiftFieldErrors>({});
  const [warnings, setWarnings] = useState<WorkloadIssue[]>([]);
  const [startDate, setStartDate] = useState(formatDateInput(startsAt));
  const [startTime, setStartTime] = useState(formatTimeInput(startsAt));
  const [endDate, setEndDate] = useState(formatDateInput(endsAt));
  const [endTime, setEndTime] = useState(formatTimeInput(endsAt));
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");

  /** New times need a fresh check, so earlier warnings no longer apply. */
  const editTime = (set: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    setWarnings([]);
  };

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");

    const nextStartsAt = combineDateAndTime(startDate, startTime);
    const nextEndsAt = combineDateAndTime(endDate, endTime);

    const nextErrors: ShiftFieldErrors = {};
    if (!nextStartsAt) nextErrors.startsAt = UNREADABLE_TIME;
    if (!nextEndsAt) nextErrors.endsAt = UNREADABLE_TIME;
    if (nextStartsAt && nextEndsAt && nextEndsAt <= nextStartsAt) {
      nextErrors.endsAt = SHIFT_TIME_MESSAGES.endBeforeStart;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setLoading(true);
    try {
      const result = await editShiftTime({
        shiftId,
        startsAt: nextStartsAt,
        endsAt: nextEndsAt,
        expectedVersion: editVersion,
        reason: reason || undefined,
        note,
        confirmedWarnings: warnings.map((w) => w.key),
      });
      if (result.ok) return onSaved(result.uncovered);
      if (result.warnings) return setWarnings(result.warnings);
      setErrors(result.fieldErrors);
      if (!result.formError) return;
      if (Object.keys(result.fieldErrors).length === 0) return onStale(result.formError);
      setFormError(result.formError);
    } catch {
      setFormError(TRY_AGAIN);
    } finally {
      setLoading(false);
    }
  }

  return (
    <DialogShell
      titleId="edit-shift-hours-title"
      title="Edit shift hours"
      subtitle={workerName ? `${workerName} will be told in the app.` : undefined}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <TimeFields
          field="startsAt"
          label="Starts"
          timeLabel="Start time"
          date={startDate}
          time={startTime}
          onDate={editTime(setStartDate)}
          onTime={editTime(setStartTime)}
          error={errors.startsAt}
        />
        <TimeFields
          field="endsAt"
          label="Ends"
          timeLabel="End time"
          date={endDate}
          time={endTime}
          onDate={editTime(setEndDate)}
          onTime={editTime(setEndTime)}
          error={errors.endsAt}
        />
        {workerName && (
          <>
            <div>
              <Label htmlFor="edit-reason">Reason</Label>
              <Select id="edit-reason" value={reason} onChange={(e) => setReason(e.target.value)} required>
                <option value="">Pick a reason</option>
                {TIME_EDIT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
              {errors.reason && <p className="mt-1 text-xs text-accent">{errors.reason}</p>}
            </div>
            <div>
              <Label htmlFor="edit-note">{reason === "OTHER" ? "Note" : "Note (optional)"}</Label>
              <Textarea
                id="edit-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={TIME_EDIT_NOTE_MAX}
                required={reason === "OTHER"}
                aria-describedby="edit-note-hint"
              />
              <p id="edit-note-hint" className="mt-1 text-xs text-neutral-600">
                Kept in the shift&apos;s activity log. {workerName} doesn&apos;t see it.
              </p>
              {errors.note && <p className="mt-1 text-xs text-accent">{errors.note}</p>}
            </div>
          </>
        )}
        {warnings.length > 0 && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-neutral-800">
            <p className="font-semibold">Check before saving</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {warnings.map((w) => (
                <li key={w.key}>{w.message}</li>
              ))}
            </ul>
          </div>
        )}
        {formError && (
          <p role="alert" className="text-sm text-accent">
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={loading} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            {warnings.length > 0 ? "Save anyway" : "Save"}
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}

function TimeFields({
  field,
  label,
  timeLabel,
  date,
  time,
  onDate,
  onTime,
  error,
}: {
  field: "startsAt" | "endsAt";
  label: string;
  timeLabel: string;
  date: string;
  time: string;
  onDate: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onTime: (e: React.ChangeEvent<HTMLInputElement>) => void;
  error?: string;
}) {
  return (
    <div>
      <Label htmlFor={`edit-${field}-date`}>{label}</Label>
      <div className="flex gap-2">
        <Input id={`edit-${field}-date`} type="date" value={date} onChange={onDate} required />
        <Input
          id={`edit-${field}-time`}
          type="text"
          autoComplete="off"
          placeholder="7:00 AM"
          value={time}
          onChange={onTime}
          aria-label={timeLabel}
          className="w-32 shrink-0"
          required
        />
      </div>
      {error && <p className="mt-1 text-xs text-accent">{error}</p>}
    </div>
  );
}

/** After an edit shortened the shift: post what nobody is on now, or leave it. */
function UncoveredDialog({
  shiftId,
  workerName,
  hours,
  onPosted,
  onClose,
}: {
  shiftId: string;
  workerName: string | null;
  hours: Hours[];
  onPosted: (hours: Hours) => void;
  onClose: () => void;
}) {
  const [posting, setPosting] = useState<Hours | null>(null);
  const [error, setError] = useState("");

  async function post(window: Hours) {
    setError("");
    setPosting(window);
    try {
      const result = await postUncoveredHours({ shiftId, startsAt: window.startsAt, endsAt: window.endsAt });
      if (result.ok) onPosted(window);
      else setError(result.error);
    } catch {
      setError("Couldn't post the shift. Try again.");
    } finally {
      setPosting(null);
    }
  }

  return (
    <DialogShell
      titleId="uncovered-hours-title"
      title="Hours saved. Post what's left?"
      subtitle="Nobody is on these hours now."
      onClose={onClose}
    >
      <ul className="space-y-3">
        {hours.map((window) => (
          <li
            key={window.startsAt.toISOString()}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 px-3 py-2"
          >
            <span className="text-sm font-semibold text-neutral-900 tabular-nums">
              {formatShiftRange(window.startsAt, window.endsAt)}
            </span>
            <Button size="sm" loading={posting === window} disabled={posting !== null} onClick={() => post(window)}>
              Post as a new shift
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-neutral-600">
        Posting starts a callout for the same unit and role.
        {workerName && ` ${workerName} won't be contacted.`}
      </p>
      {error && (
        <p role="alert" className="text-sm text-accent">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="outline" onClick={onClose} disabled={posting !== null}>
          Leave uncovered
        </Button>
      </div>
    </DialogShell>
  );
}
