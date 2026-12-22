"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { addToCallout } from "@/app/actions/callout";
import type { HandPickCandidate, HandPickNote } from "@/lib/callout/hand-pick";
import { cn } from "@/lib/utils";

const NOTE: Record<NonNullable<HandPickNote>, { label: string; className: string }> = {
  WORKING: { label: "Working then", className: "text-amber-800" },
  UNAVAILABLE: { label: "Not available", className: "text-amber-800" },
  AVAILABLE: { label: "Available", className: "text-emerald-700" },
};

/**
 * Pick specific people, from any unit, and contact them about this shift now.
 * Lists only people with the shift's role who haven't been contacted yet.
 */
export function AddStaffPanel({ shiftId, candidates }: { shiftId: string; candidates: HandPickCandidate[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [unit, setUnit] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const units = Array.from(new Set(candidates.flatMap((c) => c.units))).sort();
  const q = query.trim().toLowerCase();
  const visible = candidates.filter((c) => (!unit || c.units.includes(unit)) && c.name.toLowerCase().includes(q));
  // A live refresh can drop someone who was just contacted by a tier.
  const chosen = candidates.filter((c) => picked.has(c.id));

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function submit() {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await addToCallout(
          shiftId,
          chosen.map((c) => c.id)
        );
        setMessage(
          result.ok ? { ok: true, text: `Contacted ${result.names.join(", ")}.` } : { ok: false, text: result.error }
        );
        setPicked(new Set());
        router.refresh();
      } catch {
        setMessage({ ok: false, text: "Couldn't contact them. Check your connection and try again." });
      }
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>Add staff to this callout</CardTitle>
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <UserPlus className="h-4 w-4" aria-hidden />
          {open ? "Close" : "Pick staff"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {message && (
          <p
            role={message.ok ? "status" : "alert"}
            className={cn("text-sm", message.ok ? "text-emerald-700" : "text-accent-700")}
          >
            {message.text}
          </p>
        )}
        {!open ? (
          <p className="text-sm text-neutral-500">Pick people yourself, from any unit, without waiting for a tier.</p>
        ) : candidates.length === 0 ? (
          <p className="text-sm text-neutral-500">Everyone with this role has already been contacted.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pick-search">Name</Label>
                <Input id="pick-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="pick-unit">Unit</Label>
                <Select id="pick-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">All units</option>
                  {units.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {visible.length === 0 ? (
              <p className="text-sm text-neutral-500">No one matches.</p>
            ) : (
              <ul
                aria-label="Staff to add"
                className="max-h-72 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200"
              >
                {visible.map((c) => (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-neutral-50">
                      <input
                        type="checkbox"
                        checked={picked.has(c.id)}
                        onChange={() => toggle(c.id)}
                        className="h-5 w-5 shrink-0 rounded border-neutral-300 text-primary-700 focus-visible:ring-2 focus-visible:ring-primary-500"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-neutral-900">{c.name}</span>
                        <span className="block text-xs text-neutral-500">{c.units.join(", ") || "No unit"}</span>
                      </span>
                      {c.note && (
                        <span className={cn("whitespace-nowrap text-xs font-medium", NOTE[c.note].className)}>
                          {NOTE[c.note].label}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={submit} loading={pending} disabled={chosen.length === 0}>
              {chosen.length === 0 ? "Contact staff" : `Contact ${chosen.length} ${chosen.length === 1 ? "person" : "people"}`}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
