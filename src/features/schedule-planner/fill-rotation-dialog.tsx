"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fillFromStaffRotation, getStaffRotation, saveStaffRotation } from "@/app/actions/schedule-planner";
import type { PlannerRotation, RotationEditorData } from "@/lib/schedule-planner/load";
import { DEFAULT_ROTATION_WEEKS, sundayOf } from "@/lib/schedule-planner/rotation";
import type { PersonDay } from "@/lib/schedule-planner/store";
import { formatDayKey } from "@/lib/staffing/audit";
import { addDaysToKey } from "@/lib/timezone";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import { RotationDialog, type FillRange, type RotationDraft } from "./rotation-dialog";

const RETRY = "Something went wrong saving that. Please try again.";

const samePattern = (a: PlannerRotation | null, b: RotationDraft) =>
  !!a &&
  a.weeks === b.weeks &&
  a.startsOn === b.startsOn &&
  a.days.length === b.days.length &&
  b.days.every((d) => a.days.some((x) => x.dayIndex === d.dayIndex && x.templateId === d.templateId));

/**
 * Add a person's shifts to the live schedule from their rotation, instead of
 * one by one: set (or check) the pattern, pick the days, done. Self-contained:
 * it loads the rotation itself, so a page only needs to know who was tapped.
 */
export function FillRotationDialog({
  departmentId,
  member,
  from,
  onClose,
  onFilled,
}: {
  departmentId: string;
  member: { userId: string; name: string };
  /** First day on screen; the fill starts there, or today if that has passed. */
  from: string;
  onClose: () => void;
  /** Called after shifts were added, to reload the page behind the dialog. */
  onFilled: () => void;
}) {
  const [data, setData] = useState<RotationEditorData | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; skipped: PersonDay[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await getStaffRotation({ departmentId, userId: member.userId });
      if (loaded) setData(loaded);
      else setError("That unit no longer exists.");
    } catch {
      setError("Couldn't load the rotation. Close this and try again.");
    }
  }, [departmentId, member.userId]);
  useEffect(() => void load(), [load]);

  async function save(rotation: PlannerRotation | null, draft: RotationDraft, range: FillRange) {
    setSaving(true);
    setError(null);
    try {
      if (!samePattern(rotation, draft)) {
        const saved = await saveStaffRotation({
          departmentId,
          userId: member.userId,
          ...draft,
          expectedVersion: rotation?.version ?? null,
        });
        if (!saved.ok) return setError(saved.message);
        // The next try must save over this version, not the one first opened.
        const version = rotation ? rotation.version + 1 : 0;
        setData((prev) => prev && { ...prev, rotation: { userId: member.userId, ...draft, version } });
      }
      const result = await fillFromStaffRotation({ departmentId, userId: member.userId, ...range });
      if (!result.ok) return setError(result.message);
      setDone(result);
      onFilled();
    } catch {
      setError(RETRY);
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <DialogShell titleId="fill-done-title" title={done.message} onClose={onClose}>
        {done.skipped.length > 0 && (
          <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p className="font-semibold">Days left out</p>
            <ul className="mt-1 space-y-0.5">
              {done.skipped.map((d) => (
                <li key={d.date}>
                  {formatDayKey(d.date)} {d.code}: {d.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogShell>
    );
  }
  if (!data) {
    return (
      <DialogShell titleId="fill-loading-title" title={`${member.name}'s rotation`} onClose={onClose}>
        {error ? (
          <p role="alert" className="text-sm font-medium text-accent-700">
            {error}
          </p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-neutral-600">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading
          </p>
        )}
      </DialogShell>
    );
  }
  const first = from > data.today ? from : data.today;
  const weeks = data.rotation?.weeks ?? DEFAULT_ROTATION_WEEKS;
  return (
    <RotationDialog
      member={member}
      rotation={data.rotation}
      others={data.others}
      templates={data.templates}
      openingSunday={sundayOf(first)}
      hasDraft={false}
      fill={{ from: first, to: addDaysToKey(sundayOf(first), weeks * 7 - 1), today: data.today }}
      saving={saving}
      error={error}
      onCancel={onClose}
      onSave={(draft, range) => save(data.rotation, draft, range)}
    />
  );
}
