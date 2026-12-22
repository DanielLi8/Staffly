import { formatShiftRange } from "@/lib/utils";
import { hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";

export const SWAP_KIND_LABEL = { SWAP: "Shift Swap", GIVEAWAY: "Shift Giveaway" } as const;

interface SwapShifts {
  requesterName: string;
  targetName: string;
  giveShift: { startsAt: Date; endsAt: Date; departmentName: string; roleNeeded: string };
  receiveShift: { startsAt: Date; endsAt: Date } | null;
}

function when(shift: { startsAt: Date; endsAt: Date }) {
  return `${hospitalWeekday(shift.startsAt)}, ${hospitalMonthDay(shift.startsAt)}, ${formatShiftRange(shift.startsAt, shift.endsAt)}`;
}

/** Who gives up which shift, for one swap or giveaway in the manager's inbox. */
export function SwapShiftLines({ request: r }: { request: SwapShifts }) {
  return (
    <div className="text-xs text-neutral-500 space-y-1">
      <p>
        {r.requesterName} gives up: {when(r.giveShift)}, {r.giveShift.departmentName} ({r.giveShift.roleNeeded})
      </p>
      {r.receiveShift && (
        <p>
          {r.targetName} gives up: {when(r.receiveShift)}
        </p>
      )}
    </div>
  );
}
