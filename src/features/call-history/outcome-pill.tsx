import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Outcome, OutcomeTone } from "@/lib/call-history/outcome";

const TONE: Record<OutcomeTone, string> = {
  covered: "bg-emerald-50 text-emerald-800 border-emerald-200",
  active: "bg-primary-50 text-primary-800 border-primary-200",
  attention: "bg-amber-50 text-amber-800 border-amber-200",
  unfilled: "bg-accent-50 text-accent-700 border-accent-200",
  neutral: "bg-neutral-100 text-neutral-700 border-neutral-200",
};

export function OutcomePill({ outcome, className }: { outcome: Outcome; className?: string }) {
  return (
    <Badge variant="outline" className={cn("text-left", TONE[outcome.tone], className)}>
      {outcome.label}
    </Badge>
  );
}
