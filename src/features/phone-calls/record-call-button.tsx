"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import {
  loadCallShiftOptions,
  recordPhoneCall,
  searchCallableStaff,
  type CallableStaff,
  type CallShiftOptions,
  type RecordCallInput,
} from "@/app/actions/phone-calls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import { PHONE_CALL_NOTE_MAX, PHONE_CALL_RESULTS } from "@/lib/phone-calls/calls";
import { formatDateInput, formatTimeInput, parseTimeInput } from "@/lib/shifts/time";
import { cn } from "@/lib/utils";

/** "Record a call": who was called, about which shift, and what they said. */
export function RecordCallButton({
  shift,
  variant = "primary",
}: {
  /** Set on a shift's own page: the call is about this shift. */
  shift?: { id: string; label: string };
  variant?: "primary" | "outline";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant={variant} onClick={() => setOpen(true)}>
        <Phone className="mr-1.5 h-4 w-4" aria-hidden />
        Record a call
      </Button>
      {open && <RecordCallDialog shift={shift} onClose={() => setOpen(false)} />}
    </>
  );
}

function RecordCallDialog({ shift, onClose }: { shift?: { id: string; label: string }; onClose: () => void }) {
  const router = useRouter();
  const [person, setPerson] = useState<CallableStaff | null>(null);
  const [shiftId, setShiftId] = useState(shift?.id ?? "");
  const [options, setOptions] = useState<CallShiftOptions | null>(null);
  const [result, setResult] = useState<RecordCallInput["result"] | null>(null);
  const [note, setNote] = useState("");
  const [day, setDay] = useState(() => formatDateInput(new Date()));
  const [time, setTime] = useState(() => formatTimeInput(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const personId = person?.id;
  const fixedShift = shift !== undefined;
  useEffect(() => {
    if (fixedShift || !personId) return;
    let current = true;
    setOptions(null);
    setShiftId("");
    loadCallShiftOptions(personId)
      .then((loaded) => current && setOptions(loaded))
      .catch(() => current && setOptions({ open: [], theirs: [] }));
    return () => {
      current = false;
    };
  }, [personId, fixedShift]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsedTime = parseTimeInput(time);
    if (!person) return setError("Pick who you called.");
    if (!result) return setError("Pick what happened.");
    if (!parsedTime) return setError("Enter the time like 2:30 PM.");
    if (result === "OTHER" && !note.trim()) return setError("Add a note to say what happened.");
    setError(null);
    startTransition(async () => {
      try {
        const saved = await recordPhoneCall({
          staffId: person.id,
          shiftId: shiftId || null,
          result,
          note,
          day,
          minute: parsedTime.hours * 60 + parsedTime.minutes,
        });
        if (!saved.ok) return setError(saved.error);
        onClose();
        router.refresh();
      } catch {
        setError("Couldn't save the call. Try again.");
      }
    });
  }

  return (
    <DialogShell titleId="record-call-title" title="Record a call" subtitle={shift?.label} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <StaffPicker shiftId={shift?.id} person={person} onPick={setPerson} />

        {!shift && person && (
          <div>
            <Label htmlFor="call-shift">About which shift</Label>
            <Select id="call-shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)} disabled={!options}>
              <option value="">{options ? "Not about a shift" : "Loading shifts…"}</option>
              {options && options.open.length > 0 && (
                <optgroup label="Open shifts they could fill">
                  {options.open.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {options && options.theirs.length > 0 && (
                <optgroup label="Shifts they are on">
                  {options.theirs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>
        )}

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-neutral-700">What happened</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PHONE_CALL_RESULTS.map((r) => (
              <label
                key={r.value}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-center text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-primary-500",
                  result === r.value
                    ? "border-primary-600 bg-primary-50 text-primary-800"
                    : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
                )}
              >
                <input
                  type="radio"
                  name="call-result"
                  value={r.value}
                  checked={result === r.value}
                  onChange={() => setResult(r.value)}
                  className="sr-only"
                />
                {r.label}
              </label>
            ))}
          </div>
          {result === "SAID_YES" && (
            <p className="mt-2 text-sm text-neutral-600">
              This only records the call. It doesn&apos;t put them on the shift.
            </p>
          )}
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="call-day">Date</Label>
            <Input id="call-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="call-time">Time</Label>
            <Input id="call-time" value={time} onChange={(e) => setTime(e.target.value)} autoComplete="off" required />
          </div>
        </div>

        <div>
          <Label htmlFor="call-note">{result === "OTHER" ? "Note" : "Note (optional)"}</Label>
          <Textarea
            id="call-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={PHONE_CALL_NOTE_MAX}
            placeholder="e.g. Can come in after 3:00 PM"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-accent-200 bg-accent-50 px-3 py-2 text-sm text-accent-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={isPending}>
            Save call
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}

function StaffPicker({
  shiftId,
  person,
  onPick,
}: {
  shiftId?: string;
  person: CallableStaff | null;
  onPick: (person: CallableStaff | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CallableStaff[] | null>(null);
  const [failed, setFailed] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    let current = true;
    const wait = first.current ? 0 : 200;
    first.current = false;
    const timer = setTimeout(() => {
      searchCallableStaff(query, shiftId)
        .then((found) => {
          if (!current) return;
          setResults(found);
          setFailed(false);
        })
        .catch(() => current && setFailed(true));
    }, wait);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, shiftId]);

  if (person) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-medium text-neutral-700">Who you called</p>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-neutral-900">{person.name}</p>
            <p className="text-neutral-600">{describe(person)}</p>
            {person.phone ? (
              <a href={`tel:${person.phone}`} className="font-medium text-primary-700 hover:underline">
                {person.phone}
              </a>
            ) : (
              <p className="text-neutral-600">No phone number on file</p>
            )}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => onPick(null)}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Label htmlFor="call-staff">Who you called</Label>
      <Input
        id="call-staff"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by name"
        autoComplete="off"
      />
      <ul
        aria-label="Staff"
        className="mt-2 max-h-52 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200"
      >
        {results?.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onPick(s)}
              className="w-full px-3 py-2 text-left text-sm hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
            >
              <span className="block font-medium text-neutral-900">{s.name}</span>
              <span className="block text-neutral-600">{describe(s)}</span>
            </button>
          </li>
        ))}
        {(failed || !results || results.length === 0) && (
          <li className="px-3 py-3 text-sm text-neutral-600">
            {failed ? "Couldn't load staff. Type to try again." : results ? "Nobody by that name." : "Loading staff…"}
          </li>
        )}
      </ul>
    </div>
  );
}

function describe(person: CallableStaff): string {
  return [person.department, person.position].filter(Boolean).join(", ") || "No position on file";
}
