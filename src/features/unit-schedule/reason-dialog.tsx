"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { DialogShell } from "./dialog-shell";

export interface ReasonPrompt {
  userId: string;
  date: string;
  template: UnitScheduleTemplate;
  message: string;
  issues: string[];
}

/**
 * The rule checker allows this placement only with a recorded reason (e.g. a
 * 7th day in a row). Ask for it, then place again with it.
 */
export function ReasonDialog({
  prompt,
  onCancel,
  onConfirm,
}: {
  prompt: ReasonPrompt;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <DialogShell titleId="reason-dialog-title" title="Reason needed" subtitle={prompt.message} onClose={onCancel}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onConfirm(reason.trim());
        }}
      >
        <ul className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {prompt.issues.map((issue) => (
            <li key={issue} className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {issue}
            </li>
          ))}
        </ul>
        <div className="space-y-1.5">
          <label htmlFor="placement-reason" className="text-sm font-medium text-neutral-700">
            Reason
          </label>
          <input
            id="placement-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            required
            className="h-10 w-full rounded-md border border-neutral-300 px-3 text-base focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!reason.trim()}>
            Schedule anyway
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}
