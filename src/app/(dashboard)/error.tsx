"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Shown inside the app shell when a dashboard page fails to load. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="card-base max-w-xl p-6 space-y-3">
      <h1 className="section-title">This page didn&apos;t load</h1>
      <p className="text-sm text-neutral-600">
        Staffly couldn&apos;t get the data for this page. It is usually a dropped connection: try again, and if it keeps
        happening, let the staffing office know{error.digest ? ` (reference ${error.digest})` : ""}.
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button onClick={reset}>Try again</Button>
        <Link
          href="/"
          className="inline-flex items-center h-10 px-4 rounded-md border border-neutral-300 bg-white text-sm font-medium text-neutral-700 hover:bg-neutral-50"
        >
          Go to home
        </Link>
      </div>
    </div>
  );
}
