"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { previewSeniorityList, saveSeniorityList } from "@/app/actions/seniority";
import type { SeniorityListResult } from "@/lib/staff/seniority-list";

type Preview = Extract<SeniorityListResult, { ok: true }> & { fileName: string };

function hoursLabel(hours: number | null): string {
  return hours === null ? "none" : hours.toLocaleString("en-CA");
}

/** Upload the Excel list, check what it would change, then save it. */
export function SeniorityUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, startTransition] = useTransition();

  function read(file: File) {
    setError("");
    setSaved("");
    setPreview(null);
    const form = new FormData();
    form.set("file", file);
    startTransition(async () => {
      try {
        const result = await previewSeniorityList(form);
        if (result.ok) setPreview({ ...result, fileName: file.name });
        else setError(result.error);
      } catch {
        setError("Couldn't read the file. Check your connection and that the file is under 1 MB, then try again.");
      }
    });
  }

  function save(list: Preview) {
    setError("");
    startTransition(async () => {
      try {
        const result = await saveSeniorityList({
          fileName: list.fileName,
          entries: list.matches.map(({ userId, hours }) => ({ userId, hours })),
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setPreview(null);
        setSaved(
          result.changed === 0
            ? "Saved. Everyone's hours were already up to date."
            : `Saved. Hours changed for ${result.changed} ${result.changed === 1 ? "person" : "people"}.`
        );
        router.refresh();
      } catch {
        setError("Couldn't save. Check your connection and try again.");
      }
    });
  }

  return (
    <section className="card-base space-y-4 p-5" aria-labelledby="upload-heading">
      <div>
        <h2 id="upload-heading" className="section-title">
          Upload a new list
        </h2>
        <p className="mt-0.5 text-sm text-neutral-500">
          An Excel .xlsx file with a heading row: a &ldquo;Seniority hours&rdquo; column, plus employee ID, email or name. You can
          check it before anything is saved.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-accent-200 bg-accent-50 px-4 py-3 text-sm text-accent-700">
          {error}
        </div>
      )}
      {saved && (
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          {saved}
        </p>
      )}

      <input
        ref={input}
        type="file"
        accept=".xlsx"
        aria-label="Seniority list file"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so picking the same (corrected) file again still fires.
          e.target.value = "";
          if (file) read(file);
        }}
      />

      {!preview ? (
        <Button type="button" variant="outline" loading={pending} onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" aria-hidden />
          Choose Excel file
        </Button>
      ) : (
        <div className="space-y-4">
          <p role="status" className="text-sm text-neutral-800">
            <span className="font-semibold">{preview.fileName}</span>: {preview.matches.length} matched
            {preview.problems.length > 0 && `, ${preview.problems.length} skipped`}
            {preview.missing.length > 0 && `, ${preview.missing.length} not in the file`}.
          </p>

          {preview.problems.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <p className="flex items-center gap-1.5 text-sm font-medium text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                These rows won&apos;t be saved
              </p>
              <ul className="mt-1.5 max-h-48 space-y-1 overflow-y-auto text-xs text-amber-900">
                {preview.problems.map((p) => (
                  <li key={p.row}>
                    Row {p.row}, {p.who}: {p.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.matches.length > 0 && (
            <div className="max-h-96 overflow-y-auto rounded-lg border border-neutral-200">
              <table className="w-full text-sm">
                <caption className="sr-only">Hours in the file, most senior first</caption>
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-left text-xs font-medium text-neutral-500">
                    <th scope="col" className="px-3 py-2">
                      Name
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      Now
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      New hours
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {preview.matches.map((m) => (
                    <tr key={m.userId}>
                      <td className="px-3 py-2 text-neutral-900">
                        {m.name}
                        {m.matchedBy === "name" && <span className="block text-xs text-neutral-500">Matched by name</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-neutral-500">{hoursLabel(m.previousHours)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums text-neutral-900">{hoursLabel(m.hours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.missing.length > 0 && (
            <p className="text-xs text-neutral-600">
              Not in the file, so their hours stay as they are: {preview.missing.map((m) => m.name).join(", ")}.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {preview.matches.length > 0 && (
              <Button type="button" loading={pending} onClick={() => save(preview)}>
                Save hours for {preview.matches.length} {preview.matches.length === 1 ? "person" : "people"}
              </Button>
            )}
            <Button type="button" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
              Choose another file
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => setPreview(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
