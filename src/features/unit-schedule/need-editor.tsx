"use client";

import { useState } from "react";
import type { StaffingRole } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { CountStepper } from "@/features/staffing-targets/count-stepper";
import { STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import { formatDayKey } from "@/lib/staffing/audit";
import { formatTemplateRange } from "@/lib/staffing/templates";
import type { NeedCell } from "@/lib/staffing/needs";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { DialogShell } from "./dialog-shell";

export interface NeedEditTarget {
  template: UnitScheduleTemplate;
  role: StaffingRole;
  date: string;
  cell: NeedCell;
}

/**
 * Change how many of one role one shift needs on one day. Saves as that
 * date's override; going back to the usual number removes it.
 */
export function NeedEditor({
  target,
  saving,
  onCancel,
  onSave,
}: {
  target: NeedEditTarget;
  saving: boolean;
  onCancel: () => void;
  onSave: (count: number, reason: string | null) => void;
}) {
  const [count, setCount] = useState(target.cell.needed);
  const [reason, setReason] = useState("");
  const role = STAFFING_ROLE_LABEL[target.role];
  const label = `${target.template.label} ${role} needed`;

  return (
    <DialogShell
      titleId="need-editor-title"
      title={`${target.template.label} ${role}s needed`}
      subtitle={`${formatDayKey(target.date)}, ${formatTemplateRange(target.template)}`}
      onClose={onCancel}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(count, reason.trim() || null);
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="text-sm text-neutral-700">
            <p>
              <span className="font-semibold tabular-nums text-neutral-900">{target.cell.scheduled}</span> scheduled
              {target.cell.open > 0 && (
                <>
                  , <span className="font-semibold tabular-nums text-neutral-900">{target.cell.open}</span> open
                </>
              )}
            </p>
            <p className="text-neutral-600">Usually {target.cell.usual} on this day of the week</p>
          </div>
          <CountStepper value={count} onChange={setCount} label={label} disabled={saving} />
        </div>
        {count !== target.cell.usual && (
          <div className="space-y-1.5">
            <label htmlFor="need-reason" className="text-sm font-medium text-neutral-700">
              Reason <span className="font-normal text-neutral-500">(optional)</span>
            </label>
            <input
              id="need-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="e.g. Census 31 of 30"
              className="h-10 w-full rounded-md border border-neutral-300 px-3 text-base placeholder:text-neutral-500 focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm"
            />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={count === target.cell.needed}>
            Save
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}
