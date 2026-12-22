"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eraser, Loader2, Plus, Repeat, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { staffingRoleOf } from "@/lib/roles/staffing-role";
import { STAFFING_ROLE_LABEL, STAFFING_ROLES } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates, formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { buildNeedRows, shiftMatchesTemplate } from "@/lib/staffing/needs";
import { formatDayKey } from "@/lib/staffing/audit";
import { hospitalTime } from "@/lib/timezone";
import { buildUnitRows, shiftsByMemberDay, type UnitShift } from "@/lib/unit-schedule/grid";
import { availabilityByMemberDay, type DayAvailability } from "@/lib/unit-schedule/availability";
import { CONFLICT_LABELS_ADMIN, shiftAvailabilityConflict } from "@/lib/availability/conflicts";
import { addPeriods, periodLabel, periodStartFor, startsNewWeek } from "@/lib/unit-schedule/period";
import { paidHours } from "@/lib/schedule-rules/hours";
import { PAY_PERIOD_OVERTIME_HOURS } from "@/lib/schedule-rules/policy";
import type { UnitPeriodView, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { placeUnitShift, removeUnitShift, setUnitNeed } from "@/app/actions/unit-schedule";
import { FillRotationDialog } from "@/features/schedule-planner/fill-rotation-dialog";
import { AvailabilityTint, BrushChip, CountLegend, GridLegend } from "./grid-parts";
import { MemberName, UnitMonthTable, WEEK_LINE } from "./month-table";
import { NeedEditor, type NeedEditTarget } from "./need-editor";
import { PeriodNav } from "./period-nav";
import { ShiftPicker } from "./shift-picker";
import { ReasonDialog, type ReasonPrompt } from "./reason-dialog";

/** Tap a day, then choose its shift. */
const PICK = "PICK";
const REMOVE = "REMOVE";
const TOAST_MS = 5000;

function toShifts(view: UnitPeriodView): UnitShift[] {
  return view.shifts.map((s) => ({
    ...s,
    startsAt: new Date(s.startsAt),
    endsAt: new Date(s.endsAt),
  }));
}

/**
 * One pay period of a unit. Nurses down the side, 14 days across; tap a day to
 * choose a shift for it, or pick a shift in the toolbar first to put it on
 * every day tapped. Each placement is one `placeUnitShift`, checked server-side
 * by the schedule rule checker. Below the grid, one running count row per
 * shift and role shows scheduled vs needed for every day; tap a count to
 * change that day's needed number. Counts and hours are computed here from
 * local state, so they move the moment a placement lands, and the page
 * re-renders from the server after each write to pick up anyone else's changes.
 */
export function UnitScheduleEntry({
  view,
  canEditNeeds = true,
}: {
  view: UnitPeriodView;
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
  const [brush, setBrush] = useState<string>(PICK);
  const [picking, setPicking] = useState<{ userId: string; date: string; anchor: HTMLElement } | null>(null);
  const [filling, setFilling] = useState<{ userId: string; name: string } | null>(null);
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

  /** Paid hours in the pay period, other units included. */
  const hours = useMemo(() => {
    const out = new Map(Object.entries(view.hoursElsewhere));
    for (const s of shifts) {
      if (!s.assignedWorkerId || (s.status !== "ASSIGNED" && s.status !== "CLOSED")) continue;
      out.set(s.assignedWorkerId, (out.get(s.assignedWorkerId) ?? 0) + paidHours(s));
    }
    return out;
  }, [shifts, view.hoursElsewhere]);

  const availabilityRows = useMemo(
    () => view.availability.map((a) => ({ ...a, startsAt: new Date(a.startsAt), endsAt: new Date(a.endsAt) })),
    [view.availability]
  );
  const availability = useMemo(
    () => availabilityByMemberDay(availabilityRows, view.dayKeys, active),
    [availabilityRows, view.dayKeys, active]
  );
  /** The picker offers every shift, so it needs the off-pattern ones marked too. */
  const templates = useMemo(() => [...active, ...others], [active, others]);
  const pickerAvailability = useMemo(
    () => (picking ? availabilityByMemberDay(availabilityRows, [picking.date], templates) : null),
    [picking, availabilityRows, templates]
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

  function onCell(userId: string, date: string, cellShifts: UnitShift[], anchor: HTMLElement) {
    if (pending.has(`${userId}|${date}`)) return;
    if (brush === PICK) {
      setPicking({ userId, date, anchor });
      return;
    }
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

  const periodHref = (start: string) => `/admin/departments/${view.department.id}/schedule?period=${start}`;
  const currentStart = periodStartFor(view.today);
  const picked = picking && rows.find((row) => row.member.userId === picking.userId);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodNav
          label={periodLabel(view.periodStart)}
          prevHref={periodHref(addPeriods(view.periodStart, -1))}
          nextHref={periodHref(addPeriods(view.periodStart, 1))}
          current={
            view.periodStart === currentStart
              ? undefined
              : { href: periodHref(currentStart), label: "This pay period" }
          }
        />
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
          <ToolChip icon={Plus} label="Choose each time" selected={brush === PICK} onSelect={() => setBrush(PICK)} />
          <span className="mx-1 hidden h-6 w-px bg-neutral-200 sm:block" aria-hidden />
          {active.map((t) => (
            <BrushChip key={t.id} template={t} selected={brush === t.id} onSelect={() => setBrush(t.id)} />
          ))}
          {others.length > 0 && <span className="mx-1 hidden h-6 w-px bg-neutral-200 sm:block" aria-hidden />}
          {others.map((t) => (
            <BrushChip key={t.id} template={t} selected={brush === t.id} onSelect={() => setBrush(t.id)} />
          ))}
          <ToolChip icon={Eraser} label="Remove" selected={brush === REMOVE} onSelect={() => setBrush(REMOVE)} />
        </div>
        <p className="text-sm text-neutral-600">
          {brush === PICK
            ? "Tap a day in someone's row to choose their shift. For the same shift on many days, pick it here first."
            : brushTemplate
              ? `Every day you tap gets ${templateDisplayName(brushTemplate)} ${formatTemplateRange(brushTemplate)}.`
              : "Tap a shift to take it off the schedule."}{" "}
          Tap Rotation under a name to add all of their shifts at once. No callout goes out, and rest, overtime and availability are checked.
        </p>
      </div>

      <UnitMonthTable
        wide
        label={`${view.department.name} schedule for ${periodLabel(view.periodStart)}`}
        dayKeys={view.dayKeys}
        today={view.today}
        rows={rows}
        templates={active}
        needRows={allNeedRows}
        onEditNeed={canEditNeeds ? setNeedEdit : undefined}
        renderName={(member) => (
          <>
            <MemberName member={member} role={staffingRoleOf(member.position)} />
            <span className="flex flex-wrap items-center gap-x-2">
              <HoursLine hours={hours.get(member.userId) ?? 0} />
              {member.onRoster && (
                <button
                  type="button"
                  onClick={() => setFilling({ userId: member.userId, name: member.name })}
                  aria-label={`Add ${member.name}'s rotation`}
                  className="-ml-1 inline-flex h-7 items-center gap-1 rounded px-1 text-2xs font-medium text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <Repeat className="h-3 w-3" aria-hidden />
                  Rotation
                </button>
              )}
            </span>
          </>
        )}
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
            templates={templates}
            stripCodes={active.map((t) => t.code)}
            weekLine={startsNewWeek(view.dayKeys, d)}
            brushCode={brushTemplate?.code ?? null}
            tool={brush === PICK ? "PICK" : brush === REMOVE ? "REMOVE" : "PLACE"}
            pending={pending.has(`${member.userId}|${d}`)}
            picking={picking?.userId === member.userId && picking.date === d}
            onActivate={(cellShifts, cell) => onCell(member.userId, d, cellShifts, cell)}
          />
        )}
      />

      <GridLegend shiftNames={active.map((t) => t.label)} />
      <CountLegend editable={canEditNeeds} />

      {picking && picked && (
        <ShiftPicker
          anchor={picking.anchor}
          name={picked.member.name}
          date={picking.date}
          roleLabel={picked.role && STAFFING_ROLE_LABEL[picked.role]}
          availabilityLabel={pickerAvailability?.get(picking.userId)?.get(picking.date)?.label ?? null}
          options={templates.map((template, i) => ({
            template,
            mark: pickerAvailability?.get(picking.userId)?.get(picking.date)?.marks[i] ?? "NONE",
            need:
              allNeedRows
                .find((n) => n.template.id === template.id && n.role === picked.role)
                ?.cells.get(picking.date) ?? null,
          }))}
          shifts={(byMemberDay.get(picking.userId)?.get(picking.date) ?? []).map((shift) => ({
            shift,
            label: shiftName(shift, templates).label,
          }))}
          pending={pending.has(`${picking.userId}|${picking.date}`)}
          onPlace={(template) => {
            setPicking(null);
            void place(picking.userId, picking.date, template, null);
          }}
          onRemove={(shift) => void remove(picking.userId, picking.date, shift)}
          onClose={() => setPicking(null)}
        />
      )}
      {filling && (
        <FillRotationDialog
          key={filling.userId}
          departmentId={view.department.id}
          member={filling}
          from={view.periodStart}
          onClose={() => setFilling(null)}
          onFilled={refresh}
        />
      )}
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

function ToolChip({
  icon: Icon,
  label,
  selected,
  onSelect,
}: {
  icon: typeof Plus;
  label: string;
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
        "inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
        selected
          ? "border-primary-700 bg-primary-700 text-white"
          : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
      )}
    >
      <Icon className="h-4 w-4" aria-hidden />
      {label}
    </button>
  );
}

/** Paid hours this pay period against the full-time line; amber once it is overtime. */
function HoursLine({ hours }: { hours: number }) {
  const over = hours > PAY_PERIOD_OVERTIME_HOURS;
  return (
    <span className={cn("block text-2xs tabular-nums", over ? "font-semibold text-amber-800" : "text-neutral-600")}>
      {Math.round(hours * 100) / 100} of {PAY_PERIOD_OVERTIME_HOURS} h{over && ", overtime"}
    </span>
  );
}

/** A shift as its template's name and code, or just its hours when it matches none. */
function shiftName(
  shift: UnitShift,
  templates: readonly UnitScheduleTemplate[]
): { label: string; code: string; hours: string } {
  const clock = (d: Date) => hospitalTime(d, false).replace(/:00$/, "");
  const hours = `${clock(shift.startsAt)}-${clock(shift.endsAt)}`;
  const template = templates.find((t) => shiftMatchesTemplate(shift, t));
  return { label: template?.label ?? "Shift", code: template?.code ?? hours, hours };
}

function EntryCell({
  name,
  date,
  past,
  today,
  weekLine,
  shifts,
  availability,
  conflicts,
  templates,
  stripCodes,
  brushCode,
  tool,
  pending,
  picking,
  onActivate,
}: {
  name: string;
  date: string;
  past: boolean;
  today: boolean;
  weekLine: boolean;
  shifts: UnitShift[];
  availability: DayAvailability | null;
  conflicts: ReadonlyMap<string, string>;
  templates: UnitScheduleTemplate[];
  /** One letter per availability strip, in the same order. */
  stripCodes: string[];
  brushCode: string | null;
  tool: "PICK" | "PLACE" | "REMOVE";
  pending: boolean;
  /** Its shift picker is open. */
  picking: boolean;
  onActivate: (shifts: UnitShift[], cell: HTMLElement) => void;
}) {
  const named = shifts.map((s) => ({ shift: s, ...shiftName(s, templates) }));
  const multiple = shifts.length > 1;
  const hasAssigned = shifts.some((s) => s.status === "ASSIGNED");
  const removing = tool === "REMOVE";
  const actionable = !past && (!removing || hasAssigned);
  const what = named.length ? named.map((n) => n.code).join(" and ") : "nothing scheduled";
  const action = past
    ? "past day"
    : tool === "PICK"
      ? hasAssigned
        ? "tap to change"
        : "tap to add a shift"
      : removing
        ? hasAssigned
          ? "tap to remove"
          : ""
        : `tap to place ${brushCode}`;
  const conflict = shifts.map((s) => conflicts.get(s.id)).find(Boolean);
  const notes = [availability?.label, conflict].filter(Boolean).join(", ");

  return (
    <td
      className={cn(
        "border-b border-r border-neutral-100 p-0.5",
        today && "bg-primary-50/70",
        past && "bg-neutral-50",
        weekLine && WEEK_LINE
      )}
    >
      <button
        type="button"
        disabled={!actionable || pending}
        onClick={(e) => onActivate(shifts, e.currentTarget)}
        aria-label={`${name}, ${formatDayKey(date)}: ${what}${notes ? `, ${notes}` : ""}${action ? `, ${action}` : ""}`}
        title={notes || undefined}
        className={cn(
          "group relative flex min-h-[3.5rem] w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default",
          actionable && !named.length && "hover:bg-primary-50 hover:ring-1 hover:ring-inset hover:ring-primary-300",
          actionable && removing && "hover:bg-neutral-100"
        )}
      >
        {availability && <AvailabilityTint marks={availability.marks} />}
        {(multiple || conflict) && (
          <span className="absolute inset-0 rounded-md ring-2 ring-inset ring-amber-400" aria-hidden />
        )}
        {picking && <span className="absolute inset-0 rounded-md ring-2 ring-inset ring-primary-500" aria-hidden />}
        {pending ? (
          <Loader2 className="relative h-4 w-4 animate-spin text-primary-700 motion-reduce:animate-none" aria-hidden />
        ) : named.length ? (
          named.map((n) => (
            <span
              key={n.shift.id}
              className={cn(
                "relative flex w-full flex-col items-center rounded px-1 py-0.5 leading-tight",
                n.shift.status !== "ASSIGNED"
                  ? "bg-neutral-100 text-neutral-600"
                  : past
                    ? "bg-primary-100 text-primary-900"
                    : "bg-primary-700 text-white",
                removing && !past && n.shift.status === "ASSIGNED" && "group-hover:bg-accent-700"
              )}
            >
              <span className="max-w-full truncate text-sm font-semibold">{n.label}</span>
              <span className="max-w-full truncate text-2xs tabular-nums">{n.hours}</span>
            </span>
          ))
        ) : (
          <>
            {availability && (
              <span className="absolute inset-0 flex items-center" aria-hidden>
                {availability.marks.map((mark, i) => (
                  <span
                    key={i}
                    className={cn(
                      "flex-1 text-center text-2xs font-medium text-emerald-800",
                      actionable && "transition-opacity group-hover:opacity-0 motion-reduce:transition-none"
                    )}
                  >
                    {mark === "AVAILABLE" && stripCodes[i]}
                  </span>
                ))}
              </span>
            )}
            {actionable && (
              <span
                className="relative text-sm font-bold text-primary-700 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                aria-hidden
              >
                {tool === "PICK" ? <Plus className="h-5 w-5" /> : brushCode}
              </span>
            )}
          </>
        )}
      </button>
    </td>
  );
}
