"use client";

import type { ReactNode } from "react";
import type { StaffingRole } from "@prisma/client";
import type { TemplateView } from "@/lib/staffing/store";
import { STAFFING_ROLES, STAFFING_ROLE_LABEL, STAFFING_ROLE_NAME } from "@/lib/staffing/roles";
import { formatTemplateRange } from "@/lib/staffing/templates";
import { CountStepper } from "./count-stepper";

export interface NumberCell {
  /** One number per day behind the cell. */
  values: number[];
  dirty: boolean;
  /** Read out when the days differ, e.g. "varies: Mon 3, Tue 2". */
  variesHint?: string;
  /** Small line under the number, e.g. "usually 4". */
  note?: string;
}

/** One value for several per-day numbers, or null when they differ. */
export function sharedValue(values: readonly number[]): number | null {
  return values.every((v) => v === values[0]) ? (values[0] ?? null) : null;
}

export function valueRange(values: readonly number[]): [number, number] {
  return [Math.min(...values), Math.max(...values)];
}

/** "4", or "4–5" when the days differ. */
export function formatValues(values: readonly number[]): string {
  const [low, high] = valueRange(values);
  return low === high ? String(low) : `${low}–${high}`;
}

/** Shifts down, roles across: how many of each role every shift needs. */
export function NumbersGrid({
  caption,
  heading,
  templates,
  cell,
  totals,
  suffix,
  disabled,
  onChange,
}: {
  /** Accessible table name. */
  caption: string;
  heading?: ReactNode;
  templates: TemplateView[];
  cell: (templateId: string, role: StaffingRole) => NumberCell;
  /** Per-day totals for a shift; leaves the Total column out when absent. */
  totals?: (templateId: string) => number[];
  /** Ends each stepper's accessible name: "Day RN, weekdays". */
  suffix: string;
  disabled?: boolean;
  onChange: (templateId: string, role: StaffingRole, count: number) => void;
}) {
  return (
    <table className="w-full border-separate border-spacing-0">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-sm text-neutral-600">
          <th scope="col" className="pb-2 text-left font-semibold text-neutral-900">
            {heading ?? <span className="sr-only">Shift</span>}
          </th>
          {STAFFING_ROLES.map((role) => (
            <th key={role} scope="col" className="pb-2 text-center font-medium">
              <abbr title={STAFFING_ROLE_NAME[role]} className="no-underline">
                {STAFFING_ROLE_LABEL[role]}
              </abbr>
            </th>
          ))}
          {totals && (
            <th scope="col" className="pb-2 pl-2 text-right font-medium">
              Total
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {templates.map((t) => (
          <tr key={t.id}>
            <th scope="row" className="border-t border-neutral-100 py-2 pr-2 text-left align-top font-normal">
              <span className="block text-sm font-medium text-neutral-900">{t.label}</span>
              <span className="block whitespace-nowrap text-2xs tabular-nums text-neutral-500">{formatTemplateRange(t)}</span>
            </th>
            {STAFFING_ROLES.map((role) => {
              const c = cell(t.id, role);
              return (
                <td key={role} className="border-t border-neutral-100 py-2 text-center align-top">
                  <CountStepper
                    value={sharedValue(c.values)}
                    range={valueRange(c.values)}
                    variesHint={c.variesHint}
                    dirty={c.dirty}
                    disabled={disabled}
                    label={`${t.label} ${STAFFING_ROLE_LABEL[role]}, ${suffix}`}
                    onChange={(n) => onChange(t.id, role, n)}
                    compact="phone"
                  />
                  {c.note && <span className="block whitespace-nowrap text-2xs text-neutral-500">{c.note}</span>}
                </td>
              );
            })}
            {totals && (
              <td className="border-t border-neutral-100 py-2 pl-2 text-right align-top text-sm font-semibold leading-9 tabular-nums text-neutral-900">
                {formatValues(totals(t.id))}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
