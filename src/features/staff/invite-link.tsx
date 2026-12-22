"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hospitalDateLong } from "@/lib/timezone";

/**
 * A set-password link shown to the admin, once, right after it is made: the
 * link itself (selectable), a Copy button, when it expires and whether it was
 * also emailed. Only its hash is stored, so it can't be shown again later.
 */
export function InviteLinkBox({
  url,
  expiresAt,
  emailed,
  name,
}: {
  url: string;
  expiresAt: Date;
  emailed: boolean;
  name: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the field is selectable, so the link can still be copied by hand.
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50 p-3">
      <p className="text-sm font-medium text-primary-900">Set-password link for {name}</p>
      {/* Stacked: it also sits in the narrow Account card, where a side-by-side field shows almost none of the link. */}
      <div className="flex flex-col items-start gap-2">
        <label htmlFor="invite-link" className="sr-only">
          Set-password link
        </label>
        <input
          id="invite-link"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="h-10 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-3 text-base text-neutral-800 focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm"
        />
        <Button type="button" variant="outline" size="sm" onClick={copy} aria-live="polite">
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-xs text-neutral-600">
        {emailed ? "We also emailed it to them. " : "Send it to them yourself. "}
        It works once and expires {hospitalDateLong(expiresAt)}. It won&apos;t be shown again, but you can make a new
        one from their record.
      </p>
    </div>
  );
}
