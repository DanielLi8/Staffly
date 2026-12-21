import Link from "next/link";
import { cn } from "@/lib/utils";
import { hospitalTime } from "@/lib/timezone";
import { classifyShiftType, type ShiftType } from "@/lib/shifts/shift-type";
import { staffingRoleOf } from "@/lib/roles/staffing-role";
import { shiftCountKind } from "@/lib/staffing/needs";
import type { GridShift } from "@/lib/location-schedule/grid";

const TYPE_LABELS: Record<ShiftType, string> = { DAY: "Day", EVENING: "Evening", NIGHT: "Night" };

function cellParts(shift: Pick<GridShift, "startsAt" | "endsAt">): { type: string; times: string } {
  return {
    type: TYPE_LABELS[classifyShiftType(shift.startsAt)],
    times: `${hospitalTime(shift.startsAt, false)}-${hospitalTime(shift.endsAt, false)}`,
  };
}

/**
 * The single seam for cell wording (per report Section 6) - 24-hour hospital
 * time, e.g. "Day 07:30-15:30".
 */
export function formatCellLabel(shift: Pick<GridShift, "startsAt" | "endsAt">): string {
  const { type, times } = cellParts(shift);
  return `${type} ${times}`;
}

/** "Sick call" for `SICK_CALL`: any status the grid has no special wording for. */
export function statusWords(status: string): string {
  const words = status.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The label line: the type, then the times kept on one line, so a narrow
 * column wraps at the space ("Day" / "07:00-15:00") and never inside the
 * range ("07:00-" / "15:00").
 */
function CellLabel({ shift }: { shift: Pick<GridShift, "startsAt" | "endsAt"> }) {
  const { type, times } = cellParts(shift);
  return (
    <p className="font-semibold">
      {type} <span className="whitespace-nowrap tabular-nums">{times}</span>
    </p>
  );
}

/**
 * One day-column x roster-row cell for the day/week grid: 0 shifts renders a
 * subtle dash, 1 a single label line, 2+ stack with a warning tint - two
 * shifts assigned to one person on one day is very likely a scheduling
 * mistake worth noticing, not just rendering. A shift that no longer counts
 * as scheduled (closed, a sick call) is dashed and struck through with its
 * status, so the slot reads as a gap. `linkHref` is only passed for an actor
 * allowed to reach the shift detail page (ADMIN); everyone else gets text.
 */
export function ShiftCell({
  shifts,
  linkHref,
}: {
  shifts: GridShift[];
  linkHref?: (shift: GridShift) => string;
}) {
  if (shifts.length === 0) {
    return (
      <div className="h-full min-h-[52px] flex items-center justify-center text-neutral-300" aria-hidden>
        &ndash;
      </div>
    );
  }

  const multiple = shifts.length > 1;

  return (
    <div
      className={cn(
        "h-full min-h-[52px] p-1 space-y-1",
        multiple && "bg-amber-50/70 ring-1 ring-inset ring-amber-200 rounded-md"
      )}
    >
      {shifts.map((shift) => (
        <ShiftChip key={shift.id} shift={shift} href={linkHref?.(shift)} />
      ))}
    </div>
  );
}

function ShiftChip({ shift, href }: { shift: GridShift; href?: string }) {
  const counted = shiftCountKind(shift) === "SCHEDULED";
  const className = cn(
    "block rounded-md border px-1.5 py-1 text-2xs leading-tight",
    counted
      ? "bg-white border-neutral-200 text-neutral-800"
      : "bg-neutral-50 border-dashed border-neutral-300 text-neutral-600"
  );
  const body = (
    <>
      <div className={cn(!counted && "line-through")}>
        <CellLabel shift={shift} />
      </div>
      <p className={counted ? "truncate text-neutral-500" : "text-neutral-600"}>
        {counted ? `Unit ${shift.unit}` : `${statusWords(shift.status)}, not counted`}
      </p>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={cn(className, "hover:ring-1 hover:ring-primary-300 transition-shadow")}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}

/**
 * A posted shift nobody holds yet, in the grid's "Open shifts" row: a dashed
 * clinical-red outline, since an unfilled slot is the thing to notice.
 */
export function OpenShiftChip({ shift, href }: { shift: GridShift; href?: string }) {
  const role = staffingRoleOf(shift.roleNeeded) ?? shift.roleNeeded;
  const className =
    "block rounded-md border border-dashed border-accent-300 bg-accent-50 px-1.5 py-1 text-2xs leading-tight text-accent-700";
  const body = (
    <>
      <CellLabel shift={shift} />
      <p className="truncate">Open, {role}</p>
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cn(className, "transition-shadow hover:ring-1 hover:ring-accent-300")}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}
