"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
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
import { planPeriodLabel } from "@/lib/schedule-planner/period";
import { rotationShifts } from "@/lib/schedule-planner/rotation";
import type { DraftShift } from "@/lib/schedule-planner/store";
import { formatDayKey } from "@/lib/staffing/audit";
import { buildNeedRows } from "@/lib/staffing/needs";
import { STAFFING_ROLES, STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import { buildTargetBook } from "@/lib/staffing/targets";
import { activeTemplates, formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import { CONFLICT_LABELS_ADMIN, shiftAvailabilityConflict } from "@/lib/availability/conflicts";
import { availabilityByMemberDay, type DayAvailability } from "@/lib/unit-schedule/availability";
import { buildUnitRows, shiftCode, shiftsByMemberDay, type UnitShift } from "@/lib/unit-schedule/grid";
import { monthLabel } from "@/lib/unit-schedule/month";
import type { UnitScheduleMember, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import { AvailabilityTint, BrushChip, CountLegend, GridLegend } from "@/features/unit-schedule/grid-parts";
import { UnitMonthTable } from "@/features/unit-schedule/month-table";
import { NeedEditor, type NeedEditTarget } from "@/features/unit-schedule/need-editor";
import { ReasonDialog, type ReasonPrompt } from "@/features/unit-schedule/reason-dialog";
import type { PlannerNotice } from "./schedule-planner";

const REMOVE = "REMOVE";
const RETRY = "Something went wrong saving that. Please try again.";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const WHO = { ALL: "Everyone", ROTATION: "On a rotation", NONE: "No rotation" } as const;
type Who = keyof typeof WHO;

/**
 * A draft schedule, one month at a time. Rotations are already drawn in; pick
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
}: {
  view: PlannerView;
  plan: NonNullable<PlannerView["plan"]>;
  show: (message: string, tone?: ToastMessage["tone"]) => void;
  refresh: () => void;
  notice: PlannerNotice | null;
  onNotice: (notice: PlannerNotice | null) => void;
  onEditRotation: (userId: string) => void;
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
  const monthDraftCount = useMemo(() => {
    const out = new Map<string, number>();
    for (const d of draft) if (d.date.startsWith(unit.month)) out.set(d.userId, (out.get(d.userId) ?? 0) + 1);
    return out;
  }, [draft, unit.month]);

  const needRows = useMemo(() => {
    const position = new Map(unit.members.map((m) => [m.userId, m.position ?? ""]));
    const planned = draft.flatMap((d) => {
      const t = templateById.get(d.templateId);
      if (!t || !d.date.startsWith(unit.month)) return [];
      return [{ ...templateWindow(d.date, t), status: "ASSIGNED", roleNeeded: position.get(d.userId) ?? "", assignedWorkerId: d.userId }];
    });
    return buildNeedRows({
      dayKeys: unit.dayKeys,
      templates: active,
      roles: STAFFING_ROLES,
      book: buildTargetBook(unit.weekly, unit.overrides),
      shifts: [...live, ...planned],
    });
  }, [draft, live, unit, active, templateById]);
  const short = STAFFING_ROLES.map((role) => ({
    role,
    count: needRows
      .filter((r) => r.role === role)
      .flatMap((r) => Array.from(r.cells))
      .reduce((sum, [day, c]) => sum + (day >= unit.today ? Math.max(0, c.needed - c.scheduled) : 0), 0),
  })).filter((s) => s.count > 0);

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
      if (!t || !d.date.startsWith(unit.month)) continue;
      const conflict = shiftAvailabilityConflict(templateWindow(d.date, t), declared.filter((a) => a.userId === d.userId));
      if (conflict) out.set(`${d.userId}|${d.date}`, CONFLICT_LABELS_ADMIN[conflict]);
    }
    for (const d of notice?.days ?? []) out.set(`${d.userId}|${d.date}`, d.message);
    return out;
  }, [draft, declared, notice, templateById, unit.month]);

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
        <nav aria-label="Months in this draft" className="inline-flex rounded-full border border-neutral-200 bg-white p-0.5 shadow-sm">
          {plan.months.map((m) => (
            <Link
              key={m}
              href={`/admin/departments/${departmentId}/planner?month=${m}`}
              scroll={false}
              aria-current={m === unit.month ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                m === unit.month ? "bg-primary-700 text-white" : "text-neutral-700 hover:bg-neutral-100"
              )}
            >
              {monthLabel(m)}
            </Link>
          ))}
        </nav>
        <p className="text-sm text-neutral-600">Draft, {plural(draft.length, "shift")}. Staff can&apos;t see it yet.</p>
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
        </p>
        <p className="text-sm font-medium text-neutral-900" aria-live="polite">
          {short.length
            ? `${monthLabel(unit.month)} is still short ${short.map((s) => `${s.count} ${STAFFING_ROLE_LABEL[s.role]}`).join(", ")} ${
                short.length === 1 && short[0].count === 1 ? "shift" : "shifts"
              }.`
            : `${monthLabel(unit.month)} has everyone it needs.`}
        </p>
      </div>

      <UnitMonthTable
        label={`${unit.department.name} draft for ${monthLabel(unit.month)}`}
        dayKeys={unit.dayKeys}
        today={unit.today}
        rows={rows}
        templates={active}
        needRows={needRows}
        onEditNeed={setNeedEdit}
        renderName={(member) => (
          <RowName
            member={member}
            weeks={rotationByUser.get(member.userId)?.weeks ?? null}
            shifts={monthDraftCount.get(member.userId) ?? 0}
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
              past={date < unit.today}
              today={date === unit.today}
              draftCode={shift && (templateById.get(shift.templateId)?.code ?? "?")}
              fromRotation={shift?.fromRotation ?? false}
              liveCodes={(liveByMemberDay.get(member.userId)?.get(date) ?? []).map((s) => shiftCode(s, unit.templates).code)}
              usualCode={usualId ? (templateById.get(usualId)?.code ?? null) : null}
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

      <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Shift legend">
        {(
          [
            ["ROTATION", "From their rotation"],
            ["ADDED", "Added by hand"],
            ["LIVE", "Already on the live schedule"],
            ["USUAL", "Usually works, not in this draft"],
          ] as const
        ).map(([tone, label]) => (
          <li key={tone} className="flex items-center gap-1.5">
            <span className={cn(CHIP, CHIP_TONE[tone])} aria-hidden>
              D
            </span>
            {label}
          </li>
        ))}
      </ul>
      <GridLegend shiftNames={active.map((t) => t.label)} />
      <CountLegend />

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
  shifts,
  onEdit,
}: {
  member: UnitScheduleMember;
  weeks: number | null;
  shifts: number;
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
          {[weeks && `${weeks} wk`, plural(shifts, "shift"), member.isTeamLead && "Lead", !member.onRoster && "float"]
            .filter(Boolean)
            .join(", ")}
        </span>
      </span>
    </button>
  );
}

const CHIP =
  "relative inline-flex min-w-[1.75rem] max-w-full items-center justify-center truncate rounded px-1 text-xs font-bold leading-5";
const CHIP_TONE = {
  ROTATION: "bg-primary-100 text-primary-900 ring-1 ring-inset ring-primary-300",
  ADDED: "bg-primary-700 text-white",
  LIVE: "bg-neutral-200 text-neutral-700",
  USUAL: "border border-dashed border-neutral-400 bg-white font-medium leading-[1.125rem] text-neutral-600",
} as const;

function DraftCell({
  name,
  date,
  past,
  today,
  draftCode,
  fromRotation,
  liveCodes,
  usualCode,
  availability,
  problem,
  brushCode,
  pending,
  onActivate,
}: {
  name: string;
  date: string;
  past: boolean;
  today: boolean;
  draftCode: string | null;
  fromRotation: boolean;
  liveCodes: string[];
  usualCode: string | null;
  availability: DayAvailability | null;
  /** Outside their availability, or why the last fill or publish refused it. */
  problem: string | null;
  /** Null while the Remove tool is selected. */
  brushCode: string | null;
  pending: boolean;
  onActivate: () => void;
}) {
  const isLive = liveCodes.length > 0;
  // A draft shift can always be taken off, even on a day that has gone by.
  const actionable = brushCode ? !past && !isLive : !!draftCode;
  const chips = [
    ...liveCodes.map((code) => ({ code, tone: "LIVE" as const })),
    ...(draftCode ? [{ code: draftCode, tone: fromRotation ? ("ROTATION" as const) : ("ADDED" as const) }] : []),
  ];
  const showUsual = chips.length === 0 && !!usualCode && !past;
  const what = [
    ...liveCodes.map((c) => `${c} already on the live schedule`),
    draftCode && `${draftCode}${fromRotation ? " from rotation" : ""}`,
    showUsual && `usually ${usualCode}, not in this draft`,
  ].filter(Boolean);
  const notes = [availability?.label, problem].filter(Boolean).join(", ");
  const action = !actionable ? "" : brushCode ? `tap to place ${brushCode}` : "tap to remove";

  return (
    <td className={cn("border-b border-r border-neutral-100 p-0.5", today && "bg-primary-50/70", past && "bg-neutral-50")}>
      <button
        type="button"
        disabled={!actionable || pending}
        onClick={onActivate}
        aria-label={`${name}, ${formatDayKey(date)}: ${what.join(" and ") || "nothing scheduled"}${notes ? `, ${notes}` : ""}${
          action ? `, ${action}` : ""
        }`}
        title={notes || undefined}
        className="group relative flex h-10 w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md transition-colors hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default disabled:hover:bg-transparent"
      >
        {availability && <AvailabilityTint marks={availability.marks} />}
        {problem && <span className="absolute inset-0 rounded-md ring-2 ring-inset ring-amber-400" aria-hidden />}
        {pending ? (
          <Loader2 className="relative h-4 w-4 animate-spin text-primary-700 motion-reduce:animate-none" aria-hidden />
        ) : chips.length > 0 ? (
          chips.map((c, i) => (
            <span
              key={i}
              className={cn(CHIP, CHIP_TONE[c.tone], !brushCode && c.tone !== "LIVE" && "group-hover:bg-accent-700 group-hover:text-white")}
            >
              {c.code}
            </span>
          ))
        ) : showUsual ? (
          <span className={cn(CHIP, CHIP_TONE.USUAL)}>{usualCode}</span>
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
