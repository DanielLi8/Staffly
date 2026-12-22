"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Eraser, Loader2, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { STAFFING_ROLES } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates, formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { buildNeedRows } from "@/lib/staffing/needs";
import { formatDayKey } from "@/lib/staffing/audit";
import { buildUnitRows, shiftCode, shiftsByMemberDay, type UnitShift } from "@/lib/unit-schedule/grid";
import { availabilityByMemberDay, type DayAvailability } from "@/lib/unit-schedule/availability";
import { CONFLICT_LABELS_ADMIN, shiftAvailabilityConflict } from "@/lib/availability/conflicts";
import { addMonths, monthLabel } from "@/lib/unit-schedule/month";
import type { UnitScheduleTemplate, UnitScheduleView } from "@/lib/unit-schedule/load";
import { placeUnitShift, removeUnitShift, setUnitNeed } from "@/app/actions/unit-schedule";
import { AvailabilityTint, BrushChip, CountLegend, GridLegend } from "./grid-parts";
import { UnitMonthTable } from "./month-table";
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

  const monthHref = (month: string) => `/admin/departments/${view.department.id}/schedule?month=${month}`;
  const thisMonth = view.today.slice(0, 7);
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

      <UnitMonthTable
        label={`${view.department.name} schedule for ${monthLabel(view.month)}`}
        dayKeys={view.dayKeys}
        today={view.today}
        rows={rows}
        templates={active}
        needRows={allNeedRows}
        onEditNeed={canEditNeeds ? setNeedEdit : undefined}
        renderCell={(member, d) => (
          <EntryCell
            key={d}
            name={member.name}
            date={d}
            past={d < view.today}
            today={d === view.today}
            shifts={byMemberDay.get(member.userId)?.get(d) ?? []}
            availability={availability.get(member.userId)?.get(d) ?? null}
            conflicts={conflicts}
            templates={view.templates}
            brushCode={brushTemplate?.code ?? null}
            removing={brush === REMOVE}
            pending={pending.has(`${member.userId}|${d}`)}
            onActivate={(cellShifts) => onCell(member.userId, d, cellShifts)}
          />
        )}
      />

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
