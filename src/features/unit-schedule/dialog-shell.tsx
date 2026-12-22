"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useModalPanel } from "@/lib/use-modal-panel";

/**
 * A small centered dialog (a bottom sheet on phones) for the unit schedule
 * grid's two prompts. `z-50` over the sticky header and `!m-0` against a
 * parent `space-y-*` stack (DESIGN.md Layering Rule); Escape and focus via
 * `useModalPanel`.
 */
export function DialogShell({
  titleId,
  title,
  subtitle,
  onClose,
  wide = false,
  children,
}: {
  titleId: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** For content that needs a week across. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const panelRef = useModalPanel<HTMLDivElement>(onClose);
  return (
    <div className="fixed inset-0 z-50 !m-0 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-neutral-900/40" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-xl focus:outline-none sm:rounded-2xl",
          wide ? "sm:max-w-3xl" : "sm:max-w-md"
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-primary-900">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-neutral-600">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
