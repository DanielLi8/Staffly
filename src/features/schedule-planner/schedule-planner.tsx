"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronRight, Repeat, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { saveStaffRotation, startSchedulePlan } from "@/app/actions/schedule-planner";
import type { PlannerView } from "@/lib/schedule-planner/load";
import { DEFAULT_PLAN_MONTHS, MAX_PLAN_MONTHS, planPeriodLabel } from "@/lib/schedule-planner/period";
import { sundayOf } from "@/lib/schedule-planner/rotation";
import type { FillResult, PersonDay } from "@/lib/schedule-planner/store";
import { formatDayKey } from "@/lib/staffing/audit";
import { STAFFING_ROLE_LABEL, STAFFING_ROLE_NAME } from "@/lib/staffing/roles";
import { activeTemplates } from "@/lib/staffing/templates";
import { buildUnitRows } from "@/lib/unit-schedule/grid";
import { addMonths, monthLabel } from "@/lib/unit-schedule/month";
import { DraftGrid } from "./draft-grid";
import { plural } from "./draft-parts";
import { RotationDialog, type RotationDraft } from "./rotation-dialog";

const TOAST_MS = 5000;
const RETRY = "Something went wrong saving that. Please try again.";

export interface PlannerNotice {
  title: string;
  days: PersonDay[];
}

/**
 * The planner for one unit. With no draft open: everyone's rotation and a
 * card to start the next schedule. With one: the draft grid. The rotation
 * editor, the toast and the "didn't fit" list are shared by both.
 */
export function SchedulePlanner({ view, canEditNeeds }: { view: PlannerView; canEditNeeds: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const show = useCallback((message: string, tone: ToastMessage["tone"] = "success") => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), message, tone });
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const [notice, setNotice] = useState<PlannerNotice | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { unit, plan, rotations } = view;
  const templates = [
    ...activeTemplates(unit.templates, unit.department.shiftPattern),
    ...unit.templates.filter((t) => t.pattern !== unit.department.shiftPattern),
  ];
  const member = unit.members.find((m) => m.userId === editing) ?? null;
  const rotationOf = (userId: string) => rotations.find((r) => r.userId === userId) ?? null;

  function filled(result: Extract<FillResult, { ok: true }>) {
    show(result.message);
    setNotice(result.skipped.length ? { title: "Rotation days that didn't fit", days: result.skipped } : null);
    refresh();
  }

  async function saveRotation(userId: string, draft: RotationDraft) {
    setSaving(true);
    setError(null);
    try {
      const result = await saveStaffRotation({
        departmentId: unit.department.id,
        userId,
        ...draft,
        expectedVersion: rotationOf(userId)?.version ?? null,
      });
      if (result.ok) {
        setEditing(null);
        filled(result);
      } else {
        setError(result.message);
        refresh();
      }
    } catch {
      setError(RETRY);
    } finally {
      setSaving(false);
    }
  }

  async function start(firstMonth: string, months: number) {
    setSaving(true);
    try {
      const result = await startSchedulePlan({ departmentId: unit.department.id, firstMonth, months });
      if (result.ok) filled(result);
      else {
        show(result.message, "error");
        refresh();
      }
    } catch {
      show(RETRY, "error");
    } finally {
      setSaving(false);
    }
  }

  const edit = (userId: string) => {
    setError(null);
    setEditing(userId);
  };

  return (
    <div className="space-y-4">
      {notice && <NoticeList notice={notice} onDismiss={() => setNotice(null)} />}
      {plan ? (
        <DraftGrid view={view} plan={plan} show={show} refresh={refresh} notice={notice} onNotice={setNotice} onEditRotation={edit} canEditNeeds={canEditNeeds} />
      ) : (
        <>
          <StartCard view={view} starting={saving && !editing} onStart={start} />
          <RotationList view={view} onEdit={edit} />
        </>
      )}
      {member && (
        <RotationDialog
          key={member.userId}
          member={member}
          rotation={rotationOf(member.userId)}
          others={rotations.flatMap((rotation) => {
            const other = unit.members.find((m) => m.userId === rotation.userId);
            return other && other !== member ? [{ name: other.name, rotation }] : [];
          })}
          templates={templates}
          openingSunday={sundayOf(`${plan?.firstMonth ?? view.suggestedMonth}-01`)}
          hasDraft={!!plan}
          saving={saving}
          error={error}
          onCancel={() => setEditing(null)}
          onSave={(draft) => saveRotation(member.userId, draft)}
        />
      )}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function StartCard({
  view,
  starting,
  onStart,
}: {
  view: PlannerView;
  starting: boolean;
  onStart: (firstMonth: string, months: number) => void;
}) {
  const [firstMonth, setFirstMonth] = useState(view.suggestedMonth);
  const [months, setMonths] = useState(DEFAULT_PLAN_MONTHS);
  const thisMonth = view.unit.today.slice(0, 7);
  const people = view.unit.members.filter((m) => m.onRoster).length;
  const onRotation = view.rotations.filter((r) => view.unit.members.some((m) => m.userId === r.userId)).length;
  const selectClass =
    "h-10 rounded-md border border-neutral-300 bg-white px-2 text-base focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm";
  return (
    <section className="card-base space-y-4 p-4 sm:p-5" aria-labelledby="start-schedule">
      <div>
        <h2 id="start-schedule" className="text-lg font-semibold text-primary-900">
          Start the next schedule
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-neutral-600">
          The draft is filled in from everyone&apos;s rotation ({onRotation} of {people} people have one). Then add part-time
          staff to the days still short. Staff see nothing until you publish.
          {view.lastPublished && ` Last published: ${planPeriodLabel(view.lastPublished)}.`}
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onStart(firstMonth, months);
        }}
      >
        <label className="grid gap-1 text-sm font-medium text-neutral-700">
          First month
          <select className={selectClass} value={firstMonth} onChange={(e) => setFirstMonth(e.target.value)}>
            {Array.from({ length: 13 }, (_, i) => addMonths(thisMonth, i)).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium text-neutral-700">
          Length
          <select className={selectClass} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {Array.from({ length: MAX_PLAN_MONTHS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {plural(n, "month")}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" loading={starting}>
          Start draft
        </Button>
      </form>
    </section>
  );
}

function RotationList({ view, onEdit }: { view: PlannerView; onEdit: (userId: string) => void }) {
  const rows = buildUnitRows(view.unit.members.filter((m) => m.onRoster));
  return (
    <section className="card-base overflow-hidden" aria-labelledby="rotations">
      <div className="border-b border-neutral-200 px-4 py-3 sm:px-5">
        <h2 id="rotations" className="text-lg font-semibold text-primary-900">
          Rotations
        </h2>
        <p className="text-sm text-neutral-600">Set each full-time person&apos;s normal pattern once. It repeats until you change it.</p>
      </div>
      {rows.length === 0 && <p className="px-5 py-8 text-center text-sm text-neutral-600">Nobody is on this unit&apos;s roster yet.</p>}
      <ul className="divide-y divide-neutral-100">
        {rows.map(({ member, role }) => {
          const rotation = view.rotations.find((r) => r.userId === member.userId);
          return (
            <li key={member.userId}>
              <button
                type="button"
                onClick={() => onEdit(member.userId)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 sm:px-5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-neutral-900">{member.name}</span>
                  <span className="block truncate text-xs text-neutral-600" title={role ? STAFFING_ROLE_NAME[role] : undefined}>
                    {role ? STAFFING_ROLE_LABEL[role] : (member.position ?? member.title)}
                  </span>
                </span>
                {rotation ? (
                  <span className="inline-flex items-center gap-1.5 text-sm text-neutral-700">
                    <Repeat className="h-4 w-4 text-primary-700" aria-hidden />
                    {plural(rotation.weeks, "week")}, {plural(rotation.days.length, "shift")}
                  </span>
                ) : (
                  <span className="text-sm font-medium text-primary-700">Add rotation</span>
                )}
                <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const NOTICE_LIMIT = 8;

/** Days that didn't fit, with the reason for each, until dismissed. */
function NoticeList({ notice, onDismiss }: { notice: PlannerNotice; onDismiss: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? notice.days : notice.days.slice(0, NOTICE_LIMIT);
  return (
    <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{notice.title}</h2>
          <ul className="mt-1 space-y-0.5">
            {shown.map((d) => (
              <li key={`${d.userId}|${d.date}`}>
                <span className="font-medium">{d.name}</span>, {formatDayKey(d.date)} {d.code}: {d.message}
              </li>
            ))}
          </ul>
          {notice.days.length > shown.length && (
            <button type="button" onClick={() => setAll(true)} className="mt-1 font-medium underline">
              Show {notice.days.length - shown.length} more
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}
