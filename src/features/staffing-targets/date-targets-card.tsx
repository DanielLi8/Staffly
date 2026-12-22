"use client";

import { useMemo, useRef, useState } from "react";
import type { StaffingRole } from "@prisma/client";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { resetDateTargets, setDateTargets } from "@/app/actions/staffing-targets";
import type { OverrideView, StaffingTargetsView, TemplateView } from "@/lib/staffing/store";
import { describeDates } from "@/lib/staffing/audit";
import { groupDateChanges, type DateChangeGroup } from "@/lib/staffing/date-picks";
import { STAFFING_ROLES, STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import {
  MAX_OVERRIDE_DATES,
  MAX_OVERRIDE_REASON_LENGTH,
  buildTargetBook,
  effectiveTarget,
  weeklyTarget,
  type TargetBook,
} from "@/lib/staffing/targets";
import { DateCalendar, type CalendarDay } from "./date-calendar";
import { NumbersGrid, formatValues, type NumberCell } from "./numbers-grid";
import { useUnsavedWarning, type RunStaffingAction } from "./use-staffing-action";

const GROUPS_SHOWN = 5;

const cellKey = (templateId: string, role: StaffingRole) => `${templateId}|${role}`;

const seen = ({ templateId, date, role, count }: OverrideView) => ({ templateId, date, role, count });

/**
 * Numbers for particular dates: pick any dates on the calendar, set what they
 * need, save once. The numbers typed belong to the pick, so dates can still be
 * added or dropped before saving. A date set back to its usual number stops
 * being an exception.
 */
export function DateTargetsCard({
  departmentId,
  templates,
  weekly,
  overrides: allOverrides,
  today,
  run,
  pending,
}: {
  departmentId: string;
  templates: TemplateView[];
  weekly: StaffingTargetsView["weekly"];
  overrides: OverrideView[];
  today: string;
  run: RunStaffingAction;
  pending: boolean;
}) {
  const overrides = useMemo(
    () => allOverrides.filter((o) => templates.some((t) => t.id === o.templateId)),
    [allOverrides, templates]
  );
  const book = useMemo(() => buildTargetBook(weekly, overrides), [weekly, overrides]);
  const changedDates = useMemo(() => new Set(overrides.map((o) => o.date)), [overrides]);

  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState<Record<string, number>>({});
  /** null until typed in: the field then shows the reason the picked dates share. */
  const [typedReason, setTypedReason] = useState<string | null>(null);
  const top = useRef<HTMLElement>(null);

  const dates = useMemo(() => Array.from(selected).sort(), [selected]);
  const cells = templates.flatMap((t) => STAFFING_ROLES.map((role) => ({ templateId: t.id, role })));
  const savedValues = (templateId: string, role: StaffingRole) =>
    dates.map((d) => effectiveTarget(book, templateId, d, role).count);
  const changes = cells.flatMap(({ templateId, role }) => {
    const count = draft[cellKey(templateId, role)];
    return count !== undefined && savedValues(templateId, role).some((v) => v !== count) ? [{ templateId, role, count }] : [];
  });
  const changedKeys = new Set(changes.map((c) => cellKey(c.templateId, c.role)));
  const dirty = changes.length > 0;
  useUnsavedWarning(dirty);

  const onPicked = overrides.filter((o) => selected.has(o.date));
  const sharedReason = onPicked.every((o) => o.reason === onPicked[0]?.reason) ? (onPicked[0]?.reason ?? "") : "";
  const reason = typedReason ?? sharedReason;
  const tooMany = dates.length > MAX_OVERRIDE_DATES;

  function pick(next: ReadonlySet<string>) {
    setSelected(next);
    if (next.size === 0) forget();
  }

  function forget() {
    setDraft({});
    setTypedReason(null);
  }

  function clear() {
    setSelected(new Set());
    forget();
  }

  function dayInfo(key: string): CalendarDay {
    let total = 0;
    let usualTotal = 0;
    for (const { templateId, role } of cells) {
      const target = effectiveTarget(book, templateId, key, role);
      total += (selected.has(key) ? draft[cellKey(templateId, role)] : undefined) ?? target.count;
      usualTotal += target.usual;
    }
    return { total, usualTotal, changed: changedDates.has(key) || total !== usualTotal };
  }

  function cell(templateId: string, role: StaffingRole): NumberCell {
    const saved = savedValues(templateId, role);
    const usual = dates.map((d) => effectiveTarget(book, templateId, d, role).usual);
    const count = draft[cellKey(templateId, role)];
    const values = count === undefined ? saved : saved.map(() => count);
    return {
      values,
      dirty: changedKeys.has(cellKey(templateId, role)),
      variesHint: `varies: ${formatValues(values)}`,
      note: values.some((v, i) => v !== usual[i]) ? `usually ${formatValues(usual)}` : undefined,
    };
  }

  function fillSundayNumbers() {
    setDraft(
      Object.fromEntries(cells.map((c) => [cellKey(c.templateId, c.role), weeklyTarget(book, c.templateId, "SUN", c.role)]))
    );
  }

  function save() {
    run(
      () =>
        setDateTargets({
          departmentId,
          dates,
          cells: changes,
          reason: reason.trim() || null,
          expected: onPicked.filter((o) => changedKeys.has(cellKey(o.templateId, o.role))).map(seen),
        }),
      (r) => {
        if (r.ok) clear();
        else if (r.reason === "STALE") forget();
      }
    );
  }

  function backToUsual(forDates: string[]) {
    const wanted = new Set(forDates);
    run(
      () =>
        resetDateTargets({
          departmentId,
          dates: forDates,
          expected: overrides.filter((o) => wanted.has(o.date)).map(seen),
        }),
      (r) => r.ok && clear()
    );
  }

  function edit(group: DateChangeGroup<OverrideView>) {
    forget();
    setSelected(new Set(group.dates));
    setMonth(group.dates[0].slice(0, 7));
    top.current?.scrollIntoView?.({ block: "start" });
  }

  const dateCount = `${dates.length} ${dates.length === 1 ? "date" : "dates"}`;

  return (
    <section ref={top} className="card-base scroll-mt-20" aria-labelledby="date-targets-heading">
      <div className="border-b border-neutral-100 px-4 py-4 sm:px-5">
        <h2 id="date-targets-heading" className="section-title">
          Specific dates
        </h2>
        <p className="mt-0.5 text-sm text-neutral-500">
          For holidays, busy stretches or anything unlike a usual week. Tap the dates
          <span className="hidden sm:inline">, or drag across them</span>, then set how many people they need.
        </p>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_31rem]">
        <div className="px-4 py-4 sm:px-5">
          <DateCalendar
            month={month}
            today={today}
            selected={selected}
            dayInfo={dayInfo}
            onMonth={setMonth}
            onSelect={pick}
          />
          <p className="mt-3 text-sm text-neutral-500">
            The number on each date is everyone needed that day. <span className="font-semibold text-primary-700">+2</span>{" "}
            means two more than usual.
          </p>
        </div>

        <div
          role="group"
          aria-label="Numbers for the picked dates"
          className="border-t border-neutral-100 px-4 py-4 sm:px-5 lg:border-l lg:border-t-0"
        >
          {dates.length === 0 ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-center">
              <CalendarDays className="h-8 w-8 text-neutral-400" aria-hidden />
              <p className="font-semibold text-neutral-900">No dates picked</p>
              <p className="max-w-xs text-sm text-neutral-500">
                Pick one date or many. The numbers you set here go to all of them at once.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0" aria-live="polite">
                  <h3 className="font-semibold text-neutral-900">
                    {dates.length === 1 ? describeDates(dates) : `${dateCount} picked`}
                  </h3>
                  {dates.length > 1 && <p className="line-clamp-3 text-sm text-neutral-600">{describeDates(dates)}</p>}
                </div>
                <Button variant="ghost" size="sm" className="shrink-0" onClick={clear} disabled={pending}>
                  Clear
                </Button>
              </div>

              <NumbersGrid
                caption="People needed on the picked dates"
                templates={templates}
                cell={cell}
                suffix="picked dates"
                disabled={pending}
                onChange={(templateId, role, count) => setDraft((d) => ({ ...d, [cellKey(templateId, role)]: count }))}
              />

              <div>
                <label htmlFor="date-targets-reason" className="mb-1 block text-sm font-medium text-neutral-700">
                  Reason <span className="font-normal text-neutral-500">(optional)</span>
                </label>
                <Input
                  id="date-targets-reason"
                  value={reason}
                  maxLength={MAX_OVERRIDE_REASON_LENGTH}
                  placeholder="e.g. Statutory holiday"
                  disabled={pending}
                  onChange={(e) => setTypedReason(e.target.value)}
                />
              </div>

              {tooMany && (
                <p role="alert" className="text-sm text-accent">
                  Change up to {MAX_OVERRIDE_DATES} dates at a time.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={fillSundayNumbers} disabled={pending}>
                  Use Sunday numbers
                </Button>
                {onPicked.length > 0 && (
                  <Button variant="outline" onClick={() => backToUsual(dates)} disabled={pending || tooMany}>
                    Back to usual
                  </Button>
                )}
                <Button className="ml-auto" onClick={save} disabled={!dirty || tooMany} loading={pending}>
                  Save {dateCount}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ChangedDates
        overrides={overrides}
        book={book}
        templates={templates}
        pending={pending}
        onEdit={edit}
        onReset={(group) => backToUsual(group.dates)}
      />
    </section>
  );
}

function ChangedDates({
  overrides,
  book,
  templates,
  pending,
  onEdit,
  onReset,
}: {
  overrides: OverrideView[];
  book: TargetBook<OverrideView>;
  templates: TemplateView[];
  pending: boolean;
  onEdit: (group: DateChangeGroup<OverrideView>) => void;
  onReset: (group: DateChangeGroup<OverrideView>) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const groups = useMemo(() => groupDateChanges(overrides), [overrides]);
  const shown = showAll ? groups : groups.slice(0, GROUPS_SHOWN);

  return (
    <div className="border-t border-neutral-100 px-4 py-4 sm:px-5">
      <h3 id="changed-dates-heading" className="text-sm font-semibold text-neutral-700">
        Dates with their own numbers
      </h3>
      {groups.length === 0 ? (
        <p className="mt-1 text-sm text-neutral-500">None coming up. Every date uses the usual week.</p>
      ) : (
        <ul className="divide-y divide-neutral-100" aria-labelledby="changed-dates-heading">
          {shown.map((group) => {
            const name = describeDates(group.dates);
            const reasons = Array.from(new Set(group.changes.flatMap((c) => c.reason ?? [])));
            const authors = Array.from(new Set(group.changes.flatMap((c) => c.setByName ?? [])));
            return (
              <li key={group.dates[0]} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-semibold text-neutral-900">{name}</p>
                  <ul className="flex flex-wrap gap-x-4 text-sm text-neutral-700">
                    {templates.flatMap((t) =>
                      STAFFING_ROLES.flatMap((role) => {
                        const change = group.changes.find((c) => c.templateId === t.id && c.role === role);
                        if (!change) return [];
                        const usual = group.dates.map((d) => effectiveTarget(book, t.id, d, role).usual);
                        return [
                          <li key={change.id} className="tabular-nums">
                            {t.label} {STAFFING_ROLE_LABEL[role]}{" "}
                            <span className="font-semibold text-neutral-900">{change.count}</span>{" "}
                            <span className="text-neutral-500">(usually {formatValues(usual)})</span>
                          </li>,
                        ];
                      })
                    )}
                  </ul>
                  {(reasons.length > 0 || authors.length > 0) && (
                    <p className="text-sm text-neutral-500">
                      {[reasons.join("; "), authors.length > 0 && `Set by ${authors.join(", ")}`].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
                <div className="-ml-3 flex shrink-0 gap-1 sm:ml-0">
                  <Button variant="ghost" size="sm" disabled={pending} onClick={() => onEdit(group)} aria-label={`Edit ${name}`}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending || group.dates.length > MAX_OVERRIDE_DATES}
                    onClick={() => onReset(group)}
                    aria-label={`Back to usual: ${name}`}
                  >
                    Back to usual
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {groups.length > GROUPS_SHOWN && (
        <Button variant="ghost" size="sm" className="-ml-3 mt-1" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${groups.length}`}
        </Button>
      )}
    </div>
  );
}
