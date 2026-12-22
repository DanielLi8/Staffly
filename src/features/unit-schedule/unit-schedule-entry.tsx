"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Eraser, Loader2, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { dayKeyToLocalDate } from "@/lib/timezone";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { STAFFING_ROLES, STAFFING_ROLE_LABEL, STAFFING_ROLE_NAME } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates, formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { buildNeedRows, needStatus, type NeedCell } from "@/lib/staffing/needs";
import { formatDayKey } from "@/lib/staffing/audit";
import { buildUnitRows, shiftCode, shiftsByMemberDay, type UnitShift } from "@/lib/unit-schedule/grid";
import { availabilityByMemberDay, type DayAvailability } from "@/lib/unit-schedule/availability";
import { CONFLICT_LABELS_ADMIN, shiftAvailabilityConflict } from "@/lib/availability/conflicts";
import { AVAILABILITY_TINT } from "@/features/schedule/schedule-visuals";
import { addMonths, monthLabel } from "@/lib/unit-schedule/month";
import type { UnitScheduleTemplate, UnitScheduleView } from "@/lib/unit-schedule/load";
import { placeUnitShift, removeUnitShift, setUnitNeed } from "@/app/actions/unit-schedule";
import { NeedEditor, type NeedEditTarget } from "./need-editor";
import { ReasonDialog, type ReasonPrompt } from "./reason-dialog";

const REMOVE = "REMOVE";
const TOAST_MS = 5000;

function toShifts(view: UnitScheduleView): UnitShift[] {
  return view.shifts.map((s) => ({
    ...s,
    startsAt: new Date(s.startsAt),
    endsAt: new Date(s.endsAt),
  }));
}

const WEEKDAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * The monthly unit schedule entry grid. Nurses down the side, days across;
 * pick a shift (or Remove) in the toolbar, then tap cells to place it - each
 * tap is one `placeUnitShift`, checked server-side by the schedule rule
 * checker. Below the grid, one running count row per shift and role shows
 * scheduled vs needed for every day; tap a count to change that day's needed
 * number. Counts are computed here from local state, so they move the moment
 * a placement lands, and the page re-renders from the server after each
 * write to pick up anyone else's changes.
 */
export function UnitScheduleEntry({
  view,
  canEditNeeds = true,
}: {
  view: UnitScheduleView;
  /** False for a manager: only a scheduler changes how many people are needed. */
  canEditNeeds?: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [shifts, setShifts] = useState<UnitShift[]>(() => toShifts(view));
  const [overrides, setOverrides] = useState(view.overrides);
  useEffect(() => {
    setShifts(toShifts(view));
    setOverrides(view.overrides);
  }, [view]);

  const active = useMemo(
    () => activeTemplates(view.templates, view.department.shiftPattern),
    [view.templates, view.department.shiftPattern]
  );
  const others = useMemo(
    () =>
      view.templates
        .filter((t) => t.pattern !== view.department.shiftPattern)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [view.templates, view.department.shiftPattern]
  );
  const [brush, setBrush] = useState<string>(() => active[0]?.id ?? REMOVE);
  const brushTemplate = view.templates.find((t) => t.id === brush) ?? null;

  const rows = useMemo(() => buildUnitRows(view.members), [view.members]);
  const byMemberDay = useMemo(() => shiftsByMemberDay(shifts), [shifts]);
  const book = useMemo(() => buildTargetBook(view.weekly, overrides), [view.weekly, overrides]);
  const allNeedRows = useMemo(
    () =>
      buildNeedRows({
        dayKeys: view.dayKeys,
        templates: active,
        roles: STAFFING_ROLES,
        book,
        shifts,
      }),
    [view.dayKeys, active, book, shifts]
  );

  const availabilityRows = useMemo(
    () => view.availability.map((a) => ({ ...a, startsAt: new Date(a.startsAt), endsAt: new Date(a.endsAt) })),
    [view.availability]
  );
  const availability = useMemo(
    () => availabilityByMemberDay(availabilityRows, view.dayKeys, active),
    [availabilityRows, view.dayKeys, active]
  );
  /** Shift id -> why it clashes with what its worker declared. */
  const conflicts = useMemo(() => {
    const byUser = new Map<string, typeof availabilityRows>();
    for (const r of availabilityRows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
    const out = new Map<string, string>();
    for (const s of shifts) {
      const theirs = s.assignedWorkerId ? byUser.get(s.assignedWorkerId) : undefined;
      const conflict = theirs && s.status === "ASSIGNED" ? shiftAvailabilityConflict(s, theirs) : null;
      if (conflict) out.set(s.id, CONFLICT_LABELS_ADMIN[conflict]);
    }
    return out;
  }, [shifts, availabilityRows]);

  const [pending, setPending] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reasonPrompt, setReasonPrompt] = useState<ReasonPrompt | null>(null);
  const [needEdit, setNeedEdit] = useState<NeedEditTarget | null>(null);
  const [needSaving, setNeedSaving] = useState(false);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );
  const show = useCallback((message: string, tone: ToastMessage["tone"] = "success") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, tone });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const setCellPending = (key: string, on: boolean) =>
    setPending((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const refresh = () => startTransition(() => router.refresh());

  async function place(userId: string, date: string, template: UnitScheduleTemplate, reason: string | null) {
    const key = `${userId}|${date}`;
    setCellPending(key, true);
    try {
      const result = await placeUnitShift({
        departmentId: view.department.id,
        userId,
        date,
        templateId: template.id,
        reason,
      });
      if (result.ok) {
        const placed = {
          ...result.shift,
          startsAt: new Date(result.shift.startsAt),
          endsAt: new Date(result.shift.endsAt),
        };
        setShifts((prev) => [...prev.filter((s) => s.id !== placed.id), placed]);
        show(result.headsUp.length ? `${result.message} Note: ${result.headsUp.join("; ")}.` : result.message);
        refresh();
      } else if (result.reason === "NEEDS_REASON") {
        setReasonPrompt({
          userId,
          date,
          template,
          message: result.message,
          issues: result.issues,
        });
      } else {
        show(result.message, "error");
        refresh();
      }
    } catch {
      show("Something went wrong saving that. Please try again.", "error");
    } finally {
      setCellPending(key, false);
    }
  }

  async function remove(userId: string, date: string, shift: UnitShift) {
    const key = `${userId}|${date}`;
    setCellPending(key, true);
    try {
      const result = await removeUnitShift({
        departmentId: view.department.id,
        shiftId: shift.id,
        version: shift.version,
      });
      if (result.ok) {
        setShifts((prev) => prev.filter((s) => s.id !== shift.id));
        show(result.message);
      } else {
        show(result.message, "error");
      }
      refresh();
    } catch {
      show("Something went wrong saving that. Please try again.", "error");
    } finally {
      setCellPending(key, false);
    }
  }

  function onCell(userId: string, date: string, cellShifts: UnitShift[]) {
    if (pending.has(`${userId}|${date}`)) return;
    if (brush === REMOVE) {
      const removable = [...cellShifts].reverse().find((s) => s.status === "ASSIGNED");
      if (removable) void remove(userId, date, removable);
      return;
    }
    if (brushTemplate) void place(userId, date, brushTemplate, null);
  }

  async function saveNeed(target: NeedEditTarget, count: number, reason: string | null) {
    setNeedSaving(true);
    try {
      const result = await setUnitNeed({
        templateId: target.template.id,
        date: target.date,
        role: target.role,
        count,
        reason,
        expected: target.cell.overrideCount,
      });
      if (result.ok) {
        setOverrides((prev) => {
          const rest = prev.filter(
            (o) => !(o.templateId === target.template.id && o.date === target.date && o.role === target.role)
          );
          return count === target.cell.usual
            ? rest
            : [
                ...rest,
                {
                  templateId: target.template.id,
                  date: target.date,
                  role: target.role,
                  count,
                },
              ];
        });
        setNeedEdit(null);
        show(result.message);
        refresh();
      } else {
        show(result.message, "error");
        if (result.reason === "STALE") {
          setNeedEdit(null);
          refresh();
        }
      }
    } catch {
      show("Something went wrong saving that. Please try again.", "error");
    } finally {
      setNeedSaving(false);
    }
  }

  // On a phone the month scrolls sideways; open it on today, not on the 1st.
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const todayHeader = gridRef.current?.querySelector<HTMLElement>("[data-today]");
    const scroller = todayHeader?.closest<HTMLElement>(".overflow-x-auto");
    if (!todayHeader || !scroller) return;
    const staffCol = scroller.querySelector<HTMLElement>("thead th")?.offsetWidth ?? 0;
    scroller.scrollLeft = Math.max(0, todayHeader.offsetLeft - staffCol - todayHeader.offsetWidth);
  }, [view.month]);

  const monthHref = (month: string) => `/admin/departments/${view.department.id}/schedule?month=${month}`;
  const thisMonth = view.today.slice(0, 7);
  const colCount = view.dayKeys.length + 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-full border border-neutral-200 bg-white p-0.5 shadow-sm">
          <Link
            href={monthHref(addMonths(view.month, -1))}
            aria-label="Previous month"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Link>
          <h2 className="min-w-[9.5rem] px-1 text-center text-base font-semibold text-neutral-900" aria-live="polite">
            {monthLabel(view.month)}
          </h2>
          <Link
            href={monthHref(addMonths(view.month, 1))}
            aria-label="Next month"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        {view.month !== thisMonth && (
          <Link
            href={monthHref(thisMonth)}
            className="inline-flex h-10 items-center rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-700 shadow-sm transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            This month
          </Link>
        )}
        {canEditNeeds && <Link
          href={`/admin/departments/${view.department.id}/targets`}
          className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          Usual numbers
        </Link>}
      </div>

      <div className="card-base space-y-2 p-3 sm:p-4">
        <div role="radiogroup" aria-label="What a tap on the grid does" className="flex flex-wrap items-center gap-2">
          {active.map((t) => (
            <BrushChip key={t.id} template={t} selected={brush === t.id} onSelect={() => setBrush(t.id)} />
          ))}
          {others.length > 0 && <span className="mx-1 hidden h-6 w-px bg-neutral-200 sm:block" aria-hidden />}
          {others.map((t) => (
            <BrushChip key={t.id} template={t} selected={brush === t.id} onSelect={() => setBrush(t.id)} />
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={brush === REMOVE}
            onClick={() => setBrush(REMOVE)}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
              brush === REMOVE
                ? "border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
            )}
          >
            <Eraser className="h-4 w-4" aria-hidden />
            Remove
          </button>
        </div>
        <p className="text-sm text-neutral-600">
          {brushTemplate
            ? `Tap a day in someone's row to put them on ${templateDisplayName(brushTemplate)} ${formatTemplateRange(brushTemplate)}.`
            : "Tap a shift to take it off the schedule."}{" "}
          No callout goes out; each placement is checked against rest, overtime and availability rules.
        </p>
      </div>

      <div ref={gridRef}>
        <ScrollAreaX
          label={`${view.department.name} schedule for ${monthLabel(view.month)}`}
          className="card-base overflow-hidden [--staff-col:120px] sm:[--staff-col:184px]"
        >
          <table
            className="w-full table-fixed border-separate border-spacing-0 text-sm"
            style={{
              minWidth: `calc(var(--staff-col) + ${view.dayKeys.length} * 38px)`,
            }}
          >
            <colgroup>
              <col style={{ width: "var(--staff-col)" }} />
              {view.dayKeys.map((d) => (
                <col key={d} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 z-20 border-b border-r border-neutral-200 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-600"
                >
                  Staff
                </th>
                {view.dayKeys.map((d) => {
                  const date = dayKeyToLocalDate(d);
                  const weekend = date.getDay() === 0 || date.getDay() === 6;
                  const today = d === view.today;
                  return (
                    <th
                      key={d}
                      scope="col"
                      aria-label={formatDayKey(d)}
                      data-today={today || undefined}
                      className={cn(
                        "border-b border-neutral-200 px-0 py-1.5 text-center font-normal",
                        today ? "bg-primary-100" : weekend ? "bg-neutral-100" : "bg-neutral-50"
                      )}
                    >
                      <span
                        className={cn("block text-2xs", today ? "font-semibold text-primary-800" : "text-neutral-600")}
                      >
                        {WEEKDAY_LETTER[date.getDay()]}
                      </span>
                      <span
                        className={cn(
                          "block text-sm tabular-nums",
                          today ? "font-bold text-primary-900" : "font-semibold text-neutral-900"
                        )}
                      >
                        {date.getDate()}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={colCount} className="px-4 py-8 text-center text-sm text-neutral-600">
                    Nobody is on this unit&apos;s roster yet.
                  </td>
                </tr>
              )}
              {rows.map((row, i) => {
                const groupStart = i === 0 || rows[i - 1].role !== row.role;
                const byDay = byMemberDay.get(row.member.userId);
                return (
                  <Fragment key={row.member.userId}>
                    {groupStart && (
                      <tr>
                        <th
                          scope="colgroup"
                          colSpan={colCount}
                          className="border-b border-neutral-200 bg-white px-3 pb-1 pt-3 text-left text-xs font-semibold text-neutral-700"
                        >
                          <span className="sticky left-3">
                            {row.role ? STAFFING_ROLE_NAME[row.role] : "Other positions"}
                          </span>
                        </th>
                      </tr>
                    )}
                    <tr>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 border-b border-r border-neutral-100 bg-white px-3 py-1 text-left font-normal"
                      >
                        <span className="block truncate text-sm font-medium text-neutral-900" title={row.member.name}>
                          {row.member.name}
                        </span>
                        <span className="block truncate text-2xs text-neutral-600">
                          {[
                            row.role ? STAFFING_ROLE_LABEL[row.role] : row.member.position,
                            row.member.isTeamLead && "Lead",
                          ]
                            .filter(Boolean)
                            .join(", ") || row.member.title}
                          {!row.member.onRoster && ", float"}
                        </span>
                      </th>
                      {view.dayKeys.map((d) => (
                        <EntryCell
                          key={d}
                          name={row.member.name}
                          date={d}
                          past={d < view.today}
                          today={d === view.today}
                          shifts={byDay?.get(d) ?? []}
                          availability={availability.get(row.member.userId)?.get(d) ?? null}
                          conflicts={conflicts}
                          templates={view.templates}
                          brushCode={brushTemplate?.code ?? null}
                          removing={brush === REMOVE}
                          pending={pending.has(`${row.member.userId}|${d}`)}
                          onActivate={(cellShifts) => onCell(row.member.userId, d, cellShifts)}
                        />
                      ))}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={colCount}
                  className="border-y border-neutral-200 bg-neutral-50 px-3 py-2 text-left text-sm font-semibold text-neutral-900"
                >
                  <span className="sticky left-3">Scheduled / needed</span>
                </th>
              </tr>
              {active.map((template) => (
                <Fragment key={template.id}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={colCount}
                      className="bg-white px-3 pb-0.5 pt-2 text-left text-xs font-normal text-neutral-600"
                    >
                      <span className="sticky left-3">
                        <span className="font-semibold text-neutral-800">{template.label}</span>{" "}
                        <span className="tabular-nums">{formatTemplateRange(template)}</span>
                      </span>
                    </th>
                  </tr>
                  {allNeedRows
                    .filter((r) => r.template.id === template.id)
                    .map((r) => (
                      <tr key={r.role}>
                        <th
                          scope="row"
                          className="sticky left-0 z-10 border-r border-neutral-100 bg-white px-3 py-0.5 text-left text-sm font-medium text-neutral-700"
                        >
                          {STAFFING_ROLE_LABEL[r.role]}
                          {r.role === "PSW" && <span className="text-2xs font-normal text-neutral-600"> (aide)</span>}
                        </th>
                        {view.dayKeys.map((d) => {
                          const cell = r.cells.get(d)!;
                          return (
                            <CountCell
                              key={d}
                              cell={cell}
                              label={`${template.label} ${STAFFING_ROLE_LABEL[r.role]} on ${formatDayKey(d)}`}
                              editable={canEditNeeds && d >= view.today}
                              today={d === view.today}
                              onEdit={() =>
                                setNeedEdit({
                                  template,
                                  role: r.role,
                                  date: d,
                                  cell,
                                })
                              }
                            />
                          );
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tfoot>
          </table>
        </ScrollAreaX>
      </div>

      <GridLegend shiftNames={active.map((t) => t.label)} />
      <CountLegend editable={canEditNeeds} />

      {reasonPrompt && (
        <ReasonDialog
          prompt={reasonPrompt}
          onCancel={() => setReasonPrompt(null)}
          onConfirm={(reason) => {
            const p = reasonPrompt;
            setReasonPrompt(null);
            void place(p.userId, p.date, p.template, reason);
          }}
        />
      )}
      {needEdit && (
        <NeedEditor
          target={needEdit}
          saving={needSaving}
          onCancel={() => setNeedEdit(null)}
          onSave={(count, reason) => saveNeed(needEdit, count, reason)}
        />
      )}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function BrushChip({
  template,
  selected,
  onSelect,
}: {
  template: UnitScheduleTemplate;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "inline-flex h-10 items-center gap-2 rounded-full border pl-1.5 pr-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
        selected
          ? "border-primary-700 bg-primary-700 text-white"
          : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
      )}
    >
      <span
        className={cn(
          "inline-flex h-7 min-w-[1.75rem] items-center justify-center rounded-full px-1.5 text-xs font-bold",
          selected ? "bg-white/20 text-white" : "bg-primary-50 text-primary-800"
        )}
      >
        {template.code}
      </span>
      <span className="font-medium">{templateDisplayName(template)}</span>
      <span className={cn("hidden tabular-nums sm:inline", selected ? "text-white/80" : "text-neutral-600")}>
        {formatTemplateRange(template)}
      </span>
    </button>
  );
}

function EntryCell({
  name,
  date,
  past,
  today,
  shifts,
  availability,
  conflicts,
  templates,
  brushCode,
  removing,
  pending,
  onActivate,
}: {
  name: string;
  date: string;
  past: boolean;
  today: boolean;
  shifts: UnitShift[];
  availability: DayAvailability | null;
  conflicts: ReadonlyMap<string, string>;
  templates: UnitScheduleTemplate[];
  brushCode: string | null;
  removing: boolean;
  pending: boolean;
  onActivate: (shifts: UnitShift[]) => void;
}) {
  const codes = shifts.map((s) => ({ shift: s, ...shiftCode(s, templates) }));
  const multiple = shifts.length > 1;
  const hasAssigned = shifts.some((s) => s.status === "ASSIGNED");
  const actionable = !past && (removing ? hasAssigned : true);
  const what = codes.length ? codes.map((c) => c.code).join(" and ") : "nothing scheduled";
  const action = past ? "past day" : removing ? (hasAssigned ? "tap to remove" : "") : `tap to place ${brushCode}`;
  const conflict = shifts.map((s) => conflicts.get(s.id)).find(Boolean);
  const notes = [availability?.label, conflict].filter(Boolean).join(", ");

  return (
    <td
      className={cn("border-b border-r border-neutral-100 p-0.5", today && "bg-primary-50/70", past && "bg-neutral-50")}
    >
      <button
        type="button"
        disabled={!actionable || pending}
        onClick={() => onActivate(shifts)}
        aria-label={`${name}, ${formatDayKey(date)}: ${what}${notes ? `, ${notes}` : ""}${action ? `, ${action}` : ""}`}
        title={notes || undefined}
        className={cn(
          "group relative flex h-10 w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default",
          actionable && !codes.length && "hover:bg-primary-50",
          actionable && removing && "hover:bg-neutral-100"
        )}
      >
        {availability && <AvailabilityTint marks={availability.marks} />}
        {(multiple || conflict) && (
          <span className="absolute inset-0 rounded-md ring-1 ring-inset ring-amber-400" aria-hidden />
        )}
        {pending ? (
          <Loader2 className="relative h-4 w-4 animate-spin text-primary-700 motion-reduce:animate-none" aria-hidden />
        ) : codes.length ? (
          codes.map((c) => (
            <span
              key={c.shift.id}
              className={cn(
                "relative inline-flex min-w-[1.75rem] max-w-full items-center justify-center truncate rounded px-1 font-bold leading-5",
                c.templateMatch ? "text-xs" : "text-2xs",
                multiple && "leading-4",
                c.shift.status !== "ASSIGNED"
                  ? "bg-neutral-100 text-neutral-600"
                  : past
                    ? "bg-primary-100 text-primary-900"
                    : "bg-primary-700 text-white",
                removing && !past && c.shift.status === "ASSIGNED" && "group-hover:bg-accent-700"
              )}
            >
              {c.code}
            </span>
          ))
        ) : (
          actionable &&
          brushCode && (
            <span
              className="relative text-xs font-bold text-primary-500 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
              aria-hidden
            >
              {brushCode}
            </span>
          )
        )}
      </button>
    </td>
  );
}

/**
 * A day's declared availability behind the cell: one strip per shift of the
 * unit's pattern, left to right (Day | Evening | Night), so "days only" reads
 * at a glance and a whole-day declaration fills the cell.
 */
function AvailabilityTint({ marks }: { marks: DayAvailability["marks"] }) {
  return (
    <span className="absolute inset-0 flex" aria-hidden>
      {marks.map((mark, i) => (
        <span key={i} data-availability={mark} className={cn("flex-1", mark !== "NONE" && AVAILABILITY_TINT[mark])} />
      ))}
    </span>
  );
}

function GridLegend({ shiftNames }: { shiftNames: string[] }) {
  const swatch = "h-5 w-8 rounded border border-neutral-200";
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Availability legend">
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, AVAILABILITY_TINT.AVAILABLE)} aria-hidden /> Available
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, AVAILABILITY_TINT.UNAVAILABLE)} aria-hidden /> Not available
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, "bg-white")} aria-hidden /> Nothing entered
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, "border-0 bg-white ring-1 ring-inset ring-amber-400")} aria-hidden /> Two shifts, or
        outside their availability
      </li>
      <li>Each day is split left to right: {shiftNames.join(", ")}.</li>
    </ul>
  );
}

const COUNT_TONE: Record<ReturnType<typeof needStatus>, string> = {
  SHORT: "bg-accent-50 text-accent-700",
  MET: "bg-emerald-50 text-emerald-800",
  OVER: "bg-primary-50 text-primary-800",
  NONE: "text-neutral-500",
};

function CountCell({
  cell,
  label,
  editable,
  today,
  onEdit,
}: {
  cell: NeedCell;
  label: string;
  editable: boolean;
  today: boolean;
  onEdit: () => void;
}) {
  const status = needStatus(cell);
  const text = `${label}: ${cell.scheduled} scheduled of ${cell.needed} needed${cell.open ? `, ${cell.open} open` : ""}${
    cell.overridden ? `, changed from the usual ${cell.usual}` : ""
  }`;
  const body = (
    <span
      className={cn(
        "relative flex h-8 w-full items-center justify-center rounded text-2xs font-semibold tabular-nums",
        COUNT_TONE[status]
      )}
    >
      {status === "NONE" ? "-" : `${cell.scheduled}/${cell.needed}`}
      {cell.overridden && (
        <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-primary-600" aria-hidden />
      )}
    </span>
  );
  return (
    <td className={cn("p-0.5", today && "bg-primary-50/70")}>
      {editable ? (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`${text}. Change needed`}
          title={text}
          className="block w-full rounded transition-shadow hover:ring-1 hover:ring-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          {body}
        </button>
      ) : (
        <span title={text} aria-label={text} className="block">
          {body}
        </span>
      )}
    </td>
  );
}

function CountLegend({ editable }: { editable: boolean }) {
  const swatch =
    "inline-flex h-5 min-w-[2rem] items-center justify-center rounded px-1 text-2xs font-semibold tabular-nums";
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Count legend">
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.SHORT)}>2/4</span> Short
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.MET)}>4/4</span> Covered
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.OVER)}>5/4</span> Over
      </li>
      <li className="flex items-center gap-1.5">
        <span className="relative inline-flex h-5 w-5 items-center justify-center">
          <span className="h-1.5 w-1.5 rounded-full bg-primary-600" />
        </span>
        Needed number changed for that day
      </li>
      {editable && <li>Tap a count to change how many are needed that day.</li>}
    </ul>
  );
}
