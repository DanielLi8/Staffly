"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { ACCESS_ROLE_LABEL, isRosterRole } from "@/lib/roles/access-role";
import { findPosition } from "@/lib/staff/positions";
import { StaffStatusPill, TeamLeadPill } from "./staff-status-pill";
import type { StaffRow } from "./types";

type Filter = "CURRENT" | "PENDING" | "DEACTIVATED";

const FILTER_LABEL: Record<Filter, string> = {
  CURRENT: "Current",
  PENDING: "Pending",
  DEACTIVATED: "Deactivated",
};

function matchesFilter(row: StaffRow, filter: Filter): boolean {
  if (filter === "CURRENT") return row.status !== "DEACTIVATED";
  return row.status === filter;
}

function matchesQuery(row: StaffRow, q: string): boolean {
  if (!q) return true;
  const haystack = [
    row.name,
    row.email,
    row.employeeId ?? "",
    row.position ?? "",
    ACCESS_ROLE_LABEL[row.role],
    ...row.memberships.flatMap((m) => [m.name, m.code, m.title]),
  ]
    .join(" ")
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

/** The canonical label ("Registered Nurse"), or a legacy free-text value as stored. */
function positionLabel(position: string | null): string | null {
  if (!position) return null;
  return findPosition(position)?.label ?? position;
}

function Departments({ row }: { row: StaffRow }) {
  if (row.memberships.length === 0) return <p className="text-xs text-neutral-500">No department</p>;
  return (
    <p className="text-xs text-neutral-500">
      {row.memberships.map((m, i) => (
        <span key={m.departmentId}>
          {i > 0 && ", "}
          {m.name}
          {m.title ? ` (${m.title})` : ""}
        </span>
      ))}
    </p>
  );
}

/**
 * The Staff page list: search plus a status filter over every nurse, aide, manager and unit clerk,
 * each row linking to that person's record. The table is the workers table
 * from the UI review (#71): role and department fold under the name below
 * `md`, and the bid / assigned counts below `sm`, so nothing scrolls sideways.
 */
export function StaffList({ rows }: { rows: StaffRow[] }) {
  const [filter, setFilter] = useState<Filter>("CURRENT");
  const [query, setQuery] = useState("");

  const counts = useMemo(
    () => ({
      CURRENT: rows.filter((r) => matchesFilter(r, "CURRENT")).length,
      PENDING: rows.filter((r) => matchesFilter(r, "PENDING")).length,
      DEACTIVATED: rows.filter((r) => matchesFilter(r, "DEACTIVATED")).length,
    }),
    [rows]
  );
  const filters = (Object.keys(FILTER_LABEL) as Filter[]).filter((f) => f !== "PENDING" || counts[f] > 0);
  const visible = rows.filter((r) => matchesFilter(r, filter) && matchesQuery(r, query.trim()));

  return (
    <div className="card-base overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-neutral-100 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                filter === f
                  ? "border-primary-700 bg-primary-700 text-white"
                  : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
              )}
            >
              {FILTER_LABEL[f]}
              <span className={cn("tabular-nums", filter === f ? "text-white/80" : "text-neutral-500")}>
                {counts[f]}
              </span>
            </button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" aria-hidden />
          <label htmlFor="staff-search" className="sr-only">
            Search staff
          </label>
          <input
            id="staff-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, unit"
            className="h-10 w-full rounded-md border border-neutral-300 bg-white pl-9 pr-3 text-base placeholder:text-neutral-400 focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm"
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Users}
          title={rows.length === 0 ? "No staff yet" : "No one matches"}
          description={
            rows.length === 0
              ? "Use Add staff to add the first person."
              : "Try another name, or a different status filter."
          }
        />
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Staff, {FILTER_LABEL[filter].toLowerCase()}</caption>
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50/80 text-left text-xs font-medium text-neutral-500">
              <th scope="col" className="px-4 py-3">
                Name
              </th>
              <th scope="col" className="hidden px-4 py-3 md:table-cell">
                Role and department
              </th>
              <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">
                Bids
              </th>
              <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">
                Assigned
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {visible.map((row) => {
              const position = isRosterRole(row.role) ? positionLabel(row.position) : ACCESS_ROLE_LABEL[row.role];
              return (
                <tr key={row.id} className="transition-colors hover:bg-neutral-50/50">
                  <td className="px-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={row.name} size="md" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link
                            href={`/admin/workers/${row.id}`}
                            className="rounded-sm font-semibold leading-tight text-neutral-900 hover:text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                          >
                            {row.name}
                          </Link>
                          {row.isTeamLead && <TeamLeadPill />}
                        </div>
                        <p className="truncate text-xs text-neutral-500" title={row.email}>
                          {row.email}
                        </p>
                        <div className="md:hidden">
                          <p className="text-xs text-neutral-700">{position ?? "No position"}</p>
                          <Departments row={row} />
                        </div>
                        <p className="text-xs tabular-nums text-neutral-500 sm:hidden">
                          {row.bidCount} bid{row.bidCount !== 1 ? "s" : ""}, {row.assignedCount} assigned
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <p className={position ? "text-neutral-900" : "text-neutral-500"}>{position ?? "No position"}</p>
                    <Departments row={row} />
                  </td>
                  <td className="hidden px-4 py-3 text-right tabular-nums text-neutral-700 sm:table-cell">
                    {row.bidCount}
                  </td>
                  <td className="hidden px-4 py-3 text-right tabular-nums text-neutral-700 sm:table-cell">
                    {row.assignedCount}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <StaffStatusPill status={row.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
