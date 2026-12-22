import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const ARROW = "inline-flex h-10 w-10 items-center justify-center rounded-full";

/** Previous / next pay period. A null link is the end of the range, shown disabled. */
export function PeriodNav({
  label,
  prevHref,
  nextHref,
  current,
}: {
  label: string;
  prevHref: string | null;
  nextHref: string | null;
  /** The jump back to today's period; omit it when that is the one on screen. */
  current?: { href: string; label: string };
}) {
  return (
    <>
      <div className="inline-flex items-center rounded-full border border-neutral-200 bg-white p-0.5 shadow-sm">
        <Arrow href={prevHref} label="Previous pay period" icon={ChevronLeft} />
        <h2 className="min-w-[12rem] px-1 text-center text-base font-semibold text-neutral-900" aria-live="polite">
          {label}
        </h2>
        <Arrow href={nextHref} label="Next pay period" icon={ChevronRight} />
      </div>
      {current && (
        <Link
          href={current.href}
          className="inline-flex h-10 items-center rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-700 shadow-sm transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          {current.label}
        </Link>
      )}
    </>
  );
}

function Arrow({ href, label, icon: Icon }: { href: string | null; label: string; icon: typeof ChevronLeft }) {
  if (!href) {
    return (
      <span role="link" aria-disabled="true" aria-label={label} className={cn(ARROW, "text-neutral-300")}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(
        ARROW,
        "text-neutral-600 transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      )}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </Link>
  );
}
