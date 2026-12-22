import type { PayTypeClassification } from "@/lib/schedule-rules";
import { hospitalDateTime } from "@/lib/timezone";

/**
 * How an award is paid, in words. PURE. `agreedAt` is set only when overtime is
 * being paid as straight time, which needs the worker's own agreement; the
 * activity line is the lasting record of it, so it names who agreed, when, and
 * what made the shift overtime.
 */
export function awardPayNote(input: {
  workerName: string;
  payType: PayTypeClassification;
  agreedAt: Date | null;
}): { activity: string; notice: string } {
  const { workerName, payType, agreedAt } = input;
  if (payType.payType === "STRAIGHT") {
    return { activity: "Paid at straight time.", notice: "This shift is straight time." };
  }
  const why = payType.reasons.join("; ");
  if (agreedAt) {
    return {
      activity: `Paid at straight time instead of overtime (${why}): ${workerName} agreed to this on ${hospitalDateTime(agreedAt)}.`,
      notice: "This shift is paid at straight time, as you agreed.",
    };
  }
  return { activity: `Paid as overtime (${why}).`, notice: "This shift is overtime." };
}
