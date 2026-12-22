"use client";

import { useEffect, useMemo, useState } from "react";
import type { DayOfWeek, StaffingRole } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { cn } from "@/lib/utils";
import { saveWeeklyTargets } from "@/app/actions/staffing-targets";
import type { TemplateView, StaffingTargetsView } from "@/lib/staffing/store";
import { STAFFING_ROLES, STAFFING_ROLE_LABEL, STAFFING_ROLE_NAME } from "@/lib/staffing/roles";
import {
  DAY_SHORT_LABEL,
  DISPLAY_DAYS,
  WEEKDAYS,
  WEEKEND_DAYS,
  buildTargetBook,
  weeklyTarget,
} from "@/lib/staffing/targets";
import { formatTemplateRange } from "@/lib/staffing/templates";
import { CountStepper } from "./count-stepper";
import { NumbersGrid } from "./numbers-grid";
import { useUnsavedWarning, type RunStaffingAction } from "./use-staffing-action";

type Layout = "grouped" | "by-day";

const GROUPS: { id: string; label: string; sub: string; days: readonly DayOfWeek[] }[] = [
  { id: "weekdays", label: "Weekdays", sub: "Mon to Fri", days: WEEKDAYS },
  { id: "weekends", label: "Weekends", sub: "Sat and Sun", days: WEEKEND_DAYS },
];

const cellKey = (templateId: string, role: StaffingRole, day: DayOfWeek) => `${templateId}|${role}|${day}`;

/**
 * The usual week: how many of each role every shift needs, as a weekday and a
 * weekend table or one row per day. Storage is always per day of week; the
 * grouped layout is only a view, and a grouped number whose days differ shows
 * their range until the admin sets them all. Edits collect locally and go out
 * in one save, which the server refuses if anyone changed a number underneath.
 */
export function WeeklyTargetsCard({
  departmentId,
  templates,
  weekly,
  run,
  pending,
}: {
  departmentId: string;
  templates: TemplateView[];
  weekly: StaffingTargetsView["weekly"];
  run: RunStaffingAction;
  pending: boolean;
}) {
  const book = useMemo(() => buildTargetBook(weekly, []), [weekly]);
  const [layout, setLayout] = useState<Layout>("grouped");
  const [edits, setEdits] = useState<Record<string, number>>({});

  // A server refresh (our save, or someone else's) makes the edits' baseline
  // obsolete; drop any edit that now matches what is saved.
  useEffect(() => {
    setEdits((prev) => {
      const next: Record<string, number> = {};
      for (const [k, v] of Object.entries(prev)) {
        const [templateId, role, day] = k.split("|") as [string, StaffingRole, DayOfWeek];
        if (weeklyTarget(book, templateId, day, role) !== v) next[k] = v;
      }
      return next;
    });
  }, [book]);

  const saved = (t: string, r: StaffingRole, d: DayOfWeek) => weeklyTarget(book, t, d, r);
  const current = (t: string, r: StaffingRole, d: DayOfWeek) => edits[cellKey(t, r, d)] ?? saved(t, r, d);
  const dirtyKeys = Object.keys(edits);
  const dirty = dirtyKeys.length > 0;

  useUnsavedWarning(dirty);

  function setCell(templateId: string, role: StaffingRole, days: readonly DayOfWeek[], value: number) {
    setEdits((prev) => {
      const next = { ...prev };
      for (const d of days) {
        const k = cellKey(templateId, role, d);
        if (saved(templateId, role, d) === value) delete next[k];
        else next[k] = value;
      }
      return next;
    });
  }

  function save() {
    // One change per (shift, role, new number), so the history reads
    // "Day RN, Weekdays: 4 → 5" rather than five per-day lines.
    const groups = new Map<string, { templateId: string; role: StaffingRole; count: number; days: DayOfWeek[] }>();
    for (const k of dirtyKeys) {
      const [templateId, role, day] = k.split("|") as [string, StaffingRole, DayOfWeek];
      const gk = `${templateId}|${role}|${edits[k]}`;
      const g = groups.get(gk) ?? { templateId, role, count: edits[k], days: [] };
      g.days.push(day);
      groups.set(gk, g);
    }
    const changes = Array.from(groups.values()).map((g) => {
      const days = DISPLAY_DAYS.filter((d) => g.days.includes(d));
      return { ...g, days, before: days.map((d) => saved(g.templateId, g.role, d)) };
    });
    run(
      () => saveWeeklyTargets({ departmentId, changes }),
      (result) => {
        if (result.ok || result.reason === "STALE") setEdits({});
      }
    );
  }

  const dayTotal = (t: string, d: DayOfWeek) => STAFFING_ROLES.reduce((sum, r) => sum + current(t, r, d), 0);
  const changeCount = new Set(dirtyKeys.map((k) => k.split("|").slice(0, 2).join("|"))).size;

  return (
    <section className="card-base" aria-labelledby="weekly-targets-heading">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h2 id="weekly-targets-heading" className="section-title">
            Usual week
          </h2>
          <p className="mt-0.5 text-sm text-neutral-500">
            How many people every shift needs, every week. A Team Lead counts as an RN.
          </p>
        </div>
        <div role="radiogroup" aria-label="Set numbers by" className="inline-flex rounded-full bg-neutral-100 p-1">
          {(["grouped", "by-day"] as const).map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={layout === l}
              onClick={() => setLayout(l)}
              className={cn(
                "h-9 rounded-full px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                layout === l ? "bg-white text-primary-800 shadow-sm" : "text-neutral-600 hover:text-neutral-900"
              )}
            >
              {l === "grouped" ? "Weekdays and weekends" : "Each day"}
            </button>
          ))}
        </div>
      </div>

      {layout === "grouped" ? (
        <div className="grid xl:grid-cols-2 xl:divide-x xl:divide-neutral-100">
          {GROUPS.map((g) => (
            <div key={g.id} className="border-t border-neutral-100 px-4 py-4 first:border-t-0 sm:px-5 xl:border-t-0">
              <NumbersGrid
                caption={`People needed on ${g.id}`}
                heading={
                  <>
                    {g.label} <span className="block text-xs font-normal text-neutral-500">{g.sub}</span>
                  </>
                }
                templates={templates}
                suffix={g.id}
                disabled={pending}
                totals={(t) => g.days.map((d) => dayTotal(t, d))}
                cell={(t, role) => {
                  const values = g.days.map((d) => current(t, role, d));
                  return {
                    values,
                    dirty: g.days.some((d) => cellKey(t, role, d) in edits),
                    variesHint: `varies: ${g.days.map((d, i) => `${DAY_SHORT_LABEL[d]} ${values[i]}`).join(", ")}`,
                  };
                }}
                onChange={(t, role, n) => setCell(t, role, g.days, n)}
              />
            </div>
          ))}
        </div>
      ) : (
        <ScrollAreaX label="Usual week, each day" innerClassName="px-2 py-3 sm:px-3">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <caption className="sr-only">People needed on each day of the week</caption>
            <thead>
              <tr>
                <td className="sticky left-0 z-10 bg-white" />
                {templates.map((t) => (
                  <th
                    key={t.id}
                    scope="colgroup"
                    colSpan={STAFFING_ROLES.length}
                    className="whitespace-nowrap border-l border-neutral-200 px-2 pb-1 text-center font-semibold text-neutral-900"
                  >
                    {t.label}{" "}
                    <span className="text-2xs font-normal tabular-nums text-neutral-500">{formatTemplateRange(t)}</span>
                  </th>
                ))}
                <td className="border-l border-neutral-200" />
              </tr>
              <tr className="text-neutral-600">
                <th scope="col" className="sticky left-0 z-10 bg-white px-2 pb-2 text-left font-medium">
                  <span className="sr-only">Day of the week</span>
                </th>
                {templates.map((t) =>
                  STAFFING_ROLES.map((role, i) => (
                    <th
                      key={`${t.id}-${role}`}
                      scope="col"
                      className={cn("px-1 pb-2 text-center font-medium", i === 0 && "border-l border-neutral-200")}
                    >
                      <abbr title={STAFFING_ROLE_NAME[role]} className="no-underline">
                        {STAFFING_ROLE_LABEL[role]}
                      </abbr>
                    </th>
                  ))
                )}
                <th scope="col" className="border-l border-neutral-200 px-2 pb-2 text-right font-medium">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {DISPLAY_DAYS.map((d) => (
                <tr key={d}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-t border-neutral-100 bg-white px-2 py-1.5 text-left font-medium text-neutral-900"
                  >
                    {DAY_SHORT_LABEL[d]}
                  </th>
                  {templates.map((t) =>
                    STAFFING_ROLES.map((role, i) => (
                      <td
                        key={`${t.id}-${role}`}
                        className={cn(
                          "border-t border-neutral-100 px-1 py-1.5 text-center",
                          i === 0 && "border-l border-l-neutral-200"
                        )}
                      >
                        <CountStepper
                          value={current(t.id, role, d)}
                          dirty={cellKey(t.id, role, d) in edits}
                          disabled={pending}
                          label={`${t.label} ${STAFFING_ROLE_LABEL[role]}, ${DAY_SHORT_LABEL[d]}`}
                          onChange={(n) => setCell(t.id, role, [d], n)}
                          compact
                        />
                      </td>
                    ))
                  )}
                  <td className="border-l border-t border-neutral-100 border-l-neutral-200 px-2 text-right font-semibold tabular-nums text-neutral-900">
                    {templates.reduce((sum, t) => sum + dayTotal(t.id, d), 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollAreaX>
      )}

      <div
        className={cn(
          "flex flex-wrap items-center justify-end gap-3 rounded-b-xl border-t px-4 py-3 sm:px-5",
          dirty ? "border-primary-100 bg-primary-50" : "border-neutral-100"
        )}
      >
        <p className="mr-auto text-sm text-neutral-600" aria-live="polite">
          {dirty
            ? `${changeCount} unsaved ${changeCount === 1 ? "change" : "changes"}`
            : "These numbers repeat every week. For a holiday or a busy stretch, use specific dates below."}
        </p>
        {dirty && (
          <>
            <Button variant="outline" size="sm" onClick={() => setEdits({})} disabled={pending}>
              Discard
            </Button>
            <Button size="sm" onClick={save} loading={pending}>
              Save changes
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
