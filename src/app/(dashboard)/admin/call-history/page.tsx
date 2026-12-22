import Link from "next/link";
import { redirect } from "next/navigation";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { HistoryList } from "@/features/call-history/history-list";
import { getSession } from "@/lib/auth";
import {
  hasNarrowingFilter,
  historyHref,
  parseHistoryFilters,
  type HistoryType,
} from "@/lib/call-history/filters";
import { loadHistoryPage } from "@/lib/call-history/load";
import { db } from "@/lib/db";

export const metadata = { title: "Sick Call History – Staffly" };

const TABS: { type: HistoryType; label: string }[] = [
  { type: "all", label: "All" },
  { type: "sick", label: "Sick calls" },
  { type: "callout", label: "Other callouts" },
];

const COUNT_NOUN: Record<HistoryType, [one: string, many: string]> = {
  all: ["call", "calls"],
  sick: ["sick call", "sick calls"],
  callout: ["callout", "callouts"],
};

const PAGE_LINK =
  "inline-flex h-10 items-center rounded-md border border-neutral-300 bg-white px-4 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50";

export default async function CallHistoryPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker/shifts");

  const filters = parseHistoryFilters(searchParams);
  const [history, departments] = await Promise.all([
    loadHistoryPage(filters),
    db.department.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);
  const { entries, total, page, pageCount } = history;
  const narrowed = hasNarrowingFilter(filters);
  const cleared = historyHref({ type: filters.type, name: "", departmentId: "", from: "", to: "", page: 1 });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Sick calls and callouts</h1>
        <p className="mt-0.5 text-sm text-neutral-500">
          Every sick call and callout, open or closed: who was contacted, and how it ended.
        </p>
      </div>

      <nav className="flex gap-1 border-b border-neutral-200" aria-label="Type of call">
        {TABS.map((tab) => {
          const active = filters.type === tab.type;
          return (
            <Link
              key={tab.type}
              href={historyHref(filters, { type: tab.type, page: 1 })}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? "border-primary-600 text-primary-700"
                  : "border-transparent text-neutral-500 hover:text-neutral-700"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      {/* Keyed so the fields follow the URL after "Clear" or the back button. */}
      <form
        key={historyHref(filters, { page: 1 })}
        method="get"
        action="/admin/call-history"
        className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
      >
        {filters.type !== "all" && <input type="hidden" name="type" value={filters.type} />}
        <div className="col-span-2 lg:col-span-1">
          <Label htmlFor="history-name">Staff name</Label>
          <Input
            id="history-name"
            name="name"
            type="search"
            defaultValue={filters.name}
            placeholder="Called in sick or covered"
            autoComplete="off"
          />
        </div>
        <div className="col-span-2 lg:col-span-1">
          <Label htmlFor="history-department">Department</Label>
          <Select id="history-department" name="department" defaultValue={filters.departmentId}>
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="history-from">Shifts from</Label>
          <Input id="history-from" name="from" type="date" defaultValue={filters.from} />
        </div>
        <div>
          <Label htmlFor="history-to">Shifts to</Label>
          <Input id="history-to" name="to" type="date" defaultValue={filters.to} />
        </div>
        <div className="col-span-2 flex items-center gap-3 lg:col-span-1">
          <Button type="submit" variant="outline">
            Search
          </Button>
          {narrowed && (
            <Link href={cleared} className="text-sm font-medium text-primary-700 hover:underline">
              Clear
            </Link>
          )}
        </div>
      </form>

      <section aria-label="Results" className="space-y-3">
        <p className="text-sm text-neutral-500 tabular-nums">
          {total} {COUNT_NOUN[filters.type][total === 1 ? 0 : 1]}
          {narrowed && " found"}
          {pageCount > 1 && `, page ${page} of ${pageCount}`}
        </p>
        <div className="card-base overflow-hidden">
          {entries.length === 0 ? (
            <EmptyState
              icon={History}
              title={narrowed ? "Nothing matches" : "Nothing here yet"}
              description={
                narrowed
                  ? "Try another name, department or dates."
                  : "Sick calls and callouts show up here as soon as they are recorded or posted."
              }
            />
          ) : (
            <HistoryList entries={entries} />
          )}
        </div>
        {pageCount > 1 && (
          <nav aria-label="Pages" className="flex justify-between gap-3">
            {page > 1 ? (
              <Link href={historyHref(filters, { page: page - 1 })} className={PAGE_LINK}>
                Newer
              </Link>
            ) : (
              <span />
            )}
            {page < pageCount && (
              <Link href={historyHref(filters, { page: page + 1 })} className={PAGE_LINK}>
                Older
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}
