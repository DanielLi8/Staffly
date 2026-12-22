"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eraser, Loader2, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ToastMessage } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  discardSchedulePlan,
  placeDraftShift,
  publishSchedulePlan,
  removeDraftShift,
} from "@/app/actions/schedule-planner";
import { setUnitNeed } from "@/app/actions/unit-schedule";
import type { PlannerView } from "@/lib/schedule-planner/load";
import { templateWindow } from "@/lib/schedule-planner/fill";
import { draftNeedRows } from "@/lib/schedule-planner/needs";
import { planPeriodLabel } from "@/lib/schedule-planner/period";
import { rotationShifts } from "@/lib/schedule-planner/rotation";
import { inPlan } from "@/lib/schedule-planner/span";
import { paidHours } from "@/lib/schedule-rules/hours";
import type { DraftShift } from "@/lib/schedule-planner/store";
import { formatDayKey } from "@/lib/staffing/audit";
import { activeTemplates, formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { CONFLICT_LABELS_ADMIN, shiftAvailabilityConflict } from "@/lib/availability/conflicts";
import { availabilityByMemberDay, type DayAvailability } from "@/lib/unit-schedule/availability";
import { buildUnitRows, shiftsByMemberDay, type UnitShift } from "@/lib/unit-schedule/grid";
import { startsNewWeek } from "@/lib/unit-schedule/period";
import type { UnitScheduleMember, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import { AvailabilityTint, BrushChip, CountLegend, GridLegend } from "@/features/unit-schedule/grid-parts";
import { UnitMonthTable, WEEK_LINE } from "@/features/unit-schedule/month-table";
import { NeedEditor, type NeedEditTarget } from "@/features/unit-schedule/need-editor";
import { ReasonDialog, type ReasonPrompt } from "@/features/unit-schedule/reason-dialog";
import {
  DraftNav,
  liveShiftText,
  plural,
  ShiftChip,
  ShiftLegend,
  ShortSummary,
  templateText,
  type ChipTone,
  type ShiftText,
} from "./draft-parts";
import type { PlannerNotice } from "./schedule-planner";

const REMOVE = "REMOVE";
const RETRY = "Something went wrong saving that. Please try again.";

const WHO = { ALL: "Everyone", ROTATION: "On a rotation", NONE: "No rotation" } as const;
type Who = keyof typeof WHO;

/**
 * A draft schedule, one pay period at a time (or a month, as an overview). Rotations are already drawn in; pick
 * a shift and tap days to add the rest, watching the running counts below.
 * Shifts already on the live schedule show too (grey) and count, but are
 * changed on the unit schedule, not here.
 */
export function DraftGrid({
  view,
  plan,
  show,
  refresh,
  notice,
  onNotice,
  onEditRotation,
  canEditNeeds,
}: {
  view: PlannerView;
  plan: NonNullable<PlannerView["plan"]>;
  show: (message: string, tone?: ToastMessage["tone"]) => void;
  refresh: () => void;
  notice: PlannerNotice | null;
  onNotice: (notice: PlannerNotice | null) => void;
  onEditRotation: (userId: string) => void;
  /** False for a manager: only a scheduler changes how many people are needed. */
  canEditNeeds: boolean;
}) {
  const router = useRouter();
  const { unit } = view;
  const departmentId = unit.department.id;
  const [draft, setDraft] = useState(view.draft);
  useEffect(() => setDraft(view.draft), [view.draft]);

  const active = useMemo(
    () => activeTemplates(unit.templates, unit.department.shiftPattern),
    [unit.templates, unit.department.shiftPattern]
  );
  const others = unit.templates.filter((t) => t.pattern !== unit.department.shiftPattern);
  const templateById = useMemo(() => new Map(unit.templates.map((t) => [t.id, t])), [unit.templates]);
  const [brush, setBrush] = useState<string>(() => active[0]?.id ?? REMOVE);
  const brushTemplate = templateById.get(brush) ?? null;

  const [who, setWho] = useState<Who>("ALL");
  const rotationByUser = useMemo(() => new Map(view.rotations.map((r) => [r.userId, r])), [view.rotations]);
  const rows = useMemo(
    () =>
      buildUnitRows(unit.members.filter((m) => who === "ALL" || rotationByUser.has(m.userId) === (who === "ROTATION"))),
    [unit.members, who, rotationByUser]
  );
  const usual = useMemo(
    () => new Map(view.rotations.map((r) => [r.userId, rotationShifts(r, unit.dayKeys)])),
    [view.rotations, unit.dayKeys]
  );
  const draftByCell = useMemo(() => new Map(draft.map((d) => [`${d.userId}|${d.date}`, d])), [draft]);

  const live = useMemo<UnitShift[]>(
    () => unit.shifts.map((s) => ({ ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) })),
    [unit.shifts]
  );
  const liveByMemberDay = useMemo(() => shiftsByMemberDay(live), [live]);
  const wide = !plan.span.month;
  const shownDays = useMemo(() => new Set(unit.dayKeys), [unit.dayKeys]);
  /** Each person's shifts and paid hours on this unit over the days on screen, draft and live together. */
  const totals = useMemo(() => {
    const out = new Map<string, { shifts: number; hours: number }>();
    const add = (userId: string, window: { startsAt: Date; endsAt: Date }) => {
      const t = out.get(userId) ?? { shifts: 0, hours: 0 };
      out.set(userId, { shifts: t.shifts + 1, hours: t.hours + paidHours(window) });
    };
    for (const d of draft) {
      const t = templateById.get(d.templateId);
      if (t && shownDays.has(d.date)) add(d.userId, templateWindow(d.date, t));
    }
    for (const s of live) if (s.assignedWorkerId && s.status === "ASSIGNED") add(s.assignedWorkerId, s);
    return out;
  }, [draft, live, templateById, shownDays]);

  const needRows = useMemo(() => draftNeedRows(unit, draft), [unit, draft]);

  const declared = useMemo(
    () => unit.availability.map((a) => ({ ...a, startsAt: new Date(a.startsAt), endsAt: new Date(a.endsAt) })),
    [unit.availability]
  );
  const availability = useMemo(
    () => availabilityByMemberDay(declared, unit.dayKeys, active),
    [declared, unit.dayKeys, active]
  );
  /** Cell -> what is wrong there: outside what they declared, or refused by the last fill or publish. */
  const problems = useMemo(() => {
    const out = new Map<string, string>();
    for (const d of draft) {
      const t = templateById.get(d.templateId);
      if (!t || !shownDays.has(d.date)) continue;
      const conflict = shiftAvailabilityConflict(templateWindow(d.date, t), declared.filter((a) => a.userId === d.userId));
      if (conflict) out.set(`${d.userId}|${d.date}`, CONFLICT_LABELS_ADMIN[conflict]);
    }
    for (const d of notice?.days ?? []) out.set(`${d.userId}|${d.date}`, d.message);
    return out;
  }, [draft, declared, notice, templateById, shownDays]);

  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [reasonPrompt, setReasonPrompt] = useState<ReasonPrompt | null>(null);
  const [needEdit, setNeedEdit] = useState<NeedEditTarget | null>(null);
  const [confirm, setConfirm] = useState<"PUBLISH" | "DISCARD" | null>(null);
  const [busy, setBusy] = useState(false);

  async function withCell(key: string, write: () => Promise<void>) {
    setPending((prev) => new Set(prev).add(key));
    try {
      await write();
      refresh();
    } catch {
      show(RETRY, "error");
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  const place = (userId: string, date: string, template: UnitScheduleTemplate, reason: string | null) =>
    withCell(`${userId}|${date}`, async () => {
      const result = await placeDraftShift({
        departmentId,
        planId: plan.id,
        userId,
        date,
        templateId: template.id,
        replacesId: draftByCell.get(`${userId}|${date}`)?.id ?? null,
        reason,
      });
      if (result.ok) {
        setDraft((prev) => [...prev.filter((d) => d.userId !== userId || d.date !== date), result.shift]);
        show(result.headsUp.length ? `${result.message} Note: ${result.headsUp.join("; ")}.` : result.message);
      } else if (result.reason === "NEEDS_REASON") {
        setReasonPrompt({ userId, date, template, message: result.message, issues: result.issues });
      } else {
        show(result.message, "error");
      }
    });

  const remove = (shift: DraftShift) =>
    withCell(`${shift.userId}|${shift.date}`, async () => {
      const result = await removeDraftShift({ departmentId, planId: plan.id, id: shift.id });
      if (result.ok) setDraft((prev) => prev.filter((d) => d.id !== shift.id));
      show(result.message, result.ok ? "success" : "error");
    });

  async function saveNeed(target: NeedEditTarget, count: number, reason: string | null) {
    setBusy(true);
    try {
      const result = await setUnitNeed({
        templateId: target.template.id,
        date: target.date,
        role: target.role,
        count,
        reason,
        expected: target.cell.overrideCount,
      });
      show(result.message, result.ok ? "success" : "error");
      if (result.ok || result.reason === "STALE") {
        setNeedEdit(null);
        refresh();
      }
    } catch {
      show(RETRY, "error");
    } finally {
      setBusy(false);
    }
  }

  async function finish(what: "PUBLISH" | "DISCARD") {
    setBusy(true);
    try {
      const input = { departmentId, planId: plan.id };
      if (what === "PUBLISH") {
        const result = await publishSchedulePlan(input);
        show(result.message, result.ok ? "success" : "error");
        onNotice(!result.ok && result.conflicts.length ? { title: "Shifts that no longer fit", days: result.conflicts } : null);
        if (result.ok) router.push(`/admin/departments/${departmentId}/schedule?month=${plan.firstMonth}`);
      } else {
        const result = await discardSchedulePlan(input);
        show(result.message, result.ok ? "success" : "error");
        onNotice(null);
      }
      setConfirm(null);
      refresh();
    } catch {
      show(RETRY, "error");
    } finally {
      setBusy(false);
    }
  }

  const period = planPeriodLabel(plan);
  const people = new Set(draft.map((d) => d.userId)).size;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <DraftNav months={plan.months} span={plan.span} hrefBase={`/admin/departments/${departmentId}/planner?`} />
        <p className="text-sm text-neutral-600">Draft, {plural(draft.length, "shift")}. Nurses and aides can&apos;t see it yet.</p>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={() => setConfirm("DISCARD")}>
            Discard draft
          </Button>
          <Button onClick={() => setConfirm("PUBLISH")} disabled={draft.length === 0}>
            Publish
          </Button>
        </div>
      </div>

      <div className="card-base space-y-3 p-3 sm:p-4">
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
          <label className="flex items-center gap-2 text-sm font-medium text-neutral-700 sm:ml-auto">
            Show
            <select
              value={who}
              onChange={(e) => setWho(e.target.value as Who)}
              className="h-10 rounded-md border border-neutral-300 bg-white px-2 text-base focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm"
            >
              {(Object.keys(WHO) as Who[]).map((k) => (
                <option key={k} value={k}>
                  {WHO[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-sm text-neutral-600">
          {brushTemplate
            ? `Tap a day to put someone on ${templateDisplayName(brushTemplate)} ${formatTemplateRange(brushTemplate)}.`
            : "Tap a draft shift to take it off."}{" "}
          Tap a name to change their rotation.
          {unit.dayKeys.some((d) => !inPlan(plan, d)) && " Grey days are outside this draft."}
        </p>
        <ShortSummary plan={plan} today={unit.today} needRows={needRows} />
      </div>

      <UnitMonthTable
        label={`${unit.department.name} draft for ${plan.span.label}`}
        wide={wide}
        dayKeys={unit.dayKeys}
        today={unit.today}
        rows={rows}
        templates={active}
        needRows={needRows}
        onEditNeed={canEditNeeds ? setNeedEdit : undefined}
        renderName={(member) => (
          <RowName
            member={member}
            weeks={rotationByUser.get(member.userId)?.weeks ?? null}
            total={totals.get(member.userId) ?? { shifts: 0, hours: 0 }}
            onEdit={() => onEditRotation(member.userId)}
          />
        )}
        renderCell={(member, date) => {
          const key = `${member.userId}|${date}`;
          const shift = draftByCell.get(key) ?? null;
          const usualId = usual.get(member.userId)?.get(date);
          return (
            <DraftCell
              key={date}
              name={member.name}
              date={date}
              wide={wide}
              weekStart={wide && startsNewWeek(unit.dayKeys, date)}
              outside={!inPlan(plan, date)}
              past={date < unit.today}
              today={date === unit.today}
              draftText={shift && templateText(templateById.get(shift.templateId))}
              fromRotation={shift?.fromRotation ?? false}
              live={(liveByMemberDay.get(member.userId)?.get(date) ?? []).map((s) => liveShiftText(s, unit.templates))}
              usual={usualId ? templateText(templateById.get(usualId)) : null}
              availability={availability.get(member.userId)?.get(date) ?? null}
              problem={problems.get(key) ?? null}
              brushCode={brushTemplate?.code ?? null}
              pending={pending.has(key)}
              onActivate={() => {
                if (!brushTemplate) {
                  if (shift) void remove(shift);
                } else if (shift?.templateId !== brushTemplate.id) {
                  void place(member.userId, date, brushTemplate, null);
                }
              }}
            />
          );
        }}
      />

      <ShiftLegend tones={["ROTATION", "ADDED", "LIVE", "USUAL"]} />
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
          saving={busy}
          onCancel={() => setNeedEdit(null)}
          onSave={(count, reason) => saveNeed(needEdit, count, reason)}
        />
      )}
      {confirm && (
        <DialogShell
          titleId="plan-confirm-title"
          title={confirm === "PUBLISH" ? "Publish this schedule?" : "Discard this draft?"}
          subtitle={`${unit.department.name}, ${period}`}
          onClose={() => setConfirm(null)}
        >
          <p className="text-sm text-neutral-700">
            {confirm === "PUBLISH"
              ? `${plural(draft.length, "shift")} for ${people === 1 ? "1 person" : `${people} people`} will go on the live schedule. Each of them gets a notification in the app. Days that are still short stay short, and you can fill them from the unit schedule afterwards.`
              : `All ${draft.length} draft shifts will be deleted. Rotations and the live schedule stay as they are.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Keep editing
            </Button>
            <Button variant={confirm === "PUBLISH" ? "primary" : "danger"} loading={busy} onClick={() => finish(confirm)}>
              {confirm === "PUBLISH" ? "Publish schedule" : "Discard draft"}
            </Button>
          </div>
        </DialogShell>
      )}
    </>
  );
}

function RowName({
  member,
  weeks,
  total,
  onEdit,
}: {
  member: UnitScheduleMember;
  weeks: number | null;
  total: { shifts: number; hours: number };
  onEdit: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onEdit}
      disabled={!member.onRoster}
      aria-label={`${member.name}: ${weeks ? `edit ${weeks}-week rotation` : "add a rotation"}`}
      className="group block w-full rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <span
        className="block truncate text-sm font-medium text-neutral-900 group-enabled:group-hover:underline"
        title={member.name}
      >
        {member.name}
      </span>
      <span className="flex items-center gap-1 text-2xs text-neutral-600">
        {weeks && <Repeat className="h-3 w-3 shrink-0 text-primary-700" aria-hidden />}
        <span className="truncate">
          {[plural(total.shifts, "shift"), total.shifts > 0 && `${Number(total.hours.toFixed(2))} h`, member.isTeamLead && "Lead", !member.onRoster && "float"]
            .filter(Boolean)
            .join(", ")}
        </span>
      </span>
    </button>
  );
}

function DraftCell({
  name,
  date,
  wide,
  weekStart,
  outside,
  past,
  today,
  draftText,
  fromRotation,
  live,
  usual,
  availability,
  problem,
  brushCode,
  pending,
  onActivate,
}: {
  name: string;
  date: string;
  /** Two-week layout: shifts show their name and hours. */
  wide: boolean;
  /** Draw the line between the two weeks on its left. */
  weekStart: boolean;
  /** A day of this pay period that the draft doesn't cover. */
  outside: boolean;
  past: boolean;
  today: boolean;
  draftText: ShiftText | null;
  fromRotation: boolean;
  live: ShiftText[];
  usual: ShiftText | null;
  availability: DayAvailability | null;
  /** Outside their availability, or why the last fill or publish refused it. */
  problem: string | null;
  /** Null while the Remove tool is selected. */
  brushCode: string | null;
  pending: boolean;
  onActivate: () => void;
}) {
  const isLive = live.length > 0;
  // A draft shift can always be taken off, even on a day that has gone by.
  const actionable = brushCode ? !past && !outside && !isLive : !!draftText;
  const chips: { text: ShiftText; tone: ChipTone }[] = live.map((text) => ({ text, tone: "LIVE" }));
  if (draftText) chips.push({ text: draftText, tone: fromRotation ? "ROTATION" : "ADDED" });
  const showUsual = chips.length === 0 && !!usual && !past && !outside;
  const what = [
    ...live.map((s) => `${s.code} already on the live schedule`),
    draftText && `${draftText.code}${fromRotation ? " from rotation" : ""}`,
    showUsual && `usually ${usual.code}, not in this draft`,
  ].filter(Boolean);
  const notes = [outside && "not in this draft", availability?.label, problem].filter(Boolean).join(", ");
  const action = !actionable ? "" : brushCode ? `tap to place ${brushCode}` : "tap to remove";

  return (
    <td
      className={cn(
        "border-b border-r border-neutral-100 p-0.5",
        today && "bg-primary-50/70",
        (past || outside) && "bg-neutral-100",
        weekStart && WEEK_LINE
      )}
    >
      <button
        type="button"
        disabled={!actionable || pending}
        onClick={onActivate}
        aria-label={`${name}, ${formatDayKey(date)}: ${what.join(" and ") || "nothing scheduled"}${notes ? `, ${notes}` : ""}${
          action ? `, ${action}` : ""
        }`}
        title={notes || undefined}
        className={cn(
          "group relative flex w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md transition-colors hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default disabled:hover:bg-transparent",
          wide ? "min-h-[3rem] px-1 py-1" : "h-10"
        )}
      >
        {availability && <AvailabilityTint marks={availability.marks} />}
        {problem && <span className="absolute inset-0 rounded-md ring-2 ring-inset ring-amber-400" aria-hidden />}
        {pending ? (
          <Loader2 className="relative h-4 w-4 animate-spin text-primary-700 motion-reduce:animate-none" aria-hidden />
        ) : chips.length > 0 ? (
          chips.map((c, i) => (
            <ShiftChip
              key={i}
              text={c.text}
              tone={c.tone}
              wide={wide}
              className={!brushCode && c.tone !== "LIVE" ? "group-hover:bg-accent-700 group-hover:text-white" : undefined}
            />
          ))
        ) : usual && showUsual ? (
          <ShiftChip text={usual} tone="USUAL" wide={wide} />
        ) : (
          actionable && (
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
