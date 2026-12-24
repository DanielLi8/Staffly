"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HelpCircle, Home, Menu } from "lucide-react";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { HamburgerDrawer, type DrawerLink } from "@/components/layout/hamburger-drawer";
import type { Role } from "@/types";
import type { ViewMode } from "@/lib/view-mode";

/** Where a unit clerk looks at a draft schedule. */
const DRAFT_SCHEDULE = "/worker/location/draft";

interface StafflyHeaderProps {
  userName: string;
  variant: "admin" | "worker";
  role: Role;
  viewMode: ViewMode;
}

interface TitleEntry {
  match: (pathname: string) => boolean;
  title: string;
}

/**
 * Sub-page title shown in place of the wordmark. Covers every destination
 * previously reachable from the old `adminLinks`/`workerLinks` top nav, plus
 * every other page reachable under `(dashboard)` - keep this in sync when a
 * new page is added there. Order matters: more specific matches (e.g. a
 * `/new` route) must come before the broader prefix that would also match it.
 */
const pageTitles: TitleEntry[] = [
  { match: (p) => p === "/admin/shifts/new", title: "Create New Shift" },
  { match: (p) => p.startsWith("/admin/shifts/"), title: "Shift Details" },
  { match: (p) => p === "/admin/shifts", title: "Shifts" },
  { match: (p) => p.startsWith("/admin/schedule-planner"), title: "Schedule Planner" },
  { match: (p) => /^\/admin\/departments\/[^/]+\/planner$/.test(p), title: "Schedule Planner" },
  { match: (p) => p.startsWith("/admin/schedule"), title: "Location Schedule" },
  { match: (p) => p.startsWith("/admin/shift-swaps"), title: "Shift Swaps" },
  { match: (p) => p.startsWith("/admin/call-history"), title: "Sick Call History" },
  { match: (p) => p.startsWith("/admin/daily-log"), title: "Daily Log" },
  { match: (p) => p === "/admin/workers/new", title: "Add Staff" },
  { match: (p) => p === "/admin/workers/seniority", title: "Seniority List" },
  { match: (p) => p.startsWith("/admin/workers/"), title: "Staff Member" },
  { match: (p) => p === "/admin/workers", title: "Staff" },
  { match: (p) => p.startsWith("/admin/staffing-targets"), title: "Staffing Targets" },
  { match: (p) => p.startsWith("/admin/unit-schedule"), title: "Unit Schedule" },
  { match: (p) => /^\/admin\/departments\/[^/]+\/schedule$/.test(p), title: "Unit Schedule" },
  { match: (p) => /^\/admin\/departments\/[^/]+\/targets$/.test(p), title: "Staffing Targets" },
  { match: (p) => p === "/worker/shifts", title: "Available Shifts" },
  { match: (p) => p.startsWith("/worker/shifts/"), title: "Shift Details" },
  { match: (p) => p.startsWith("/worker/bids") || p.startsWith("/worker/my-bids"), title: "Shift Bids" },
  { match: (p) => p.startsWith("/worker/schedule"), title: "Your Schedule" },
  { match: (p) => p === DRAFT_SCHEDULE, title: "Draft Schedule" },
  { match: (p) => p.startsWith("/worker/location"), title: "Location Schedule" },
  { match: (p) => p === "/profile", title: "Profile" },
];

function pageTitleFor(pathname: string): string | null {
  return pageTitles.find((e) => e.match(pathname))?.title ?? null;
}

const workerMoreLinks: DrawerLink[] = [
  { href: "/worker/bids", label: "Shift Bids" },
  { href: "/worker/schedule", label: "Schedule" },
  { href: "/worker/location", label: "Location Schedule" },
];

/** A unit clerk works shifts like a nurse, and may also look at the unit's draft. */
const clerkMoreLinks: DrawerLink[] = [...workerMoreLinks, { href: DRAFT_SCHEDULE, label: "Draft Schedule" }];

/** Everything a manager can open; the rest of `/admin` is the schedulers'. */
const managerTopLinks: DrawerLink[] = [
  { href: "/admin/unit-schedule", label: "Unit Schedule" },
  { href: "/admin/schedule-planner", label: "Schedule Planner" },
  { href: "/admin/shifts", label: "Shifts" },
  { href: "/admin/shift-swaps", label: "Shift Swaps" },
];

const adminTopLinks: DrawerLink[] = [
  { href: "/admin/schedule", label: "Schedule" },
  { href: "/admin/unit-schedule", label: "Unit Schedule" },
  { href: "/admin/schedule-planner", label: "Schedule Planner" },
  { href: "/admin/shift-swaps", label: "Shift Swaps" },
  { href: "/admin/daily-log", label: "Daily Log" },
  { href: "/admin/call-history", label: "Sick Call History" },
  { href: "/admin/workers", label: "Staff" },
  { href: "/admin/staffing-targets", label: "Staffing Targets" },
];

export function StafflyHeader({ userName, variant, role, viewMode }: StafflyHeaderProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const homeHref = variant === "admin" ? "/admin" : "/worker";
  const topLinks = variant !== "admin" ? [] : role === "MANAGER" ? managerTopLinks : adminTopLinks;
  const moreLinks = variant === "admin" ? [] : role === "UNIT_CLERK" ? clerkMoreLinks : workerMoreLinks;
  const title = pathname === homeHref ? null : pageTitleFor(pathname);

  return (
    <>
      <header className="sticky top-0 z-40 bg-primary-700">
        <div className="flex h-16 w-full items-center gap-1 px-2 sm:gap-2 sm:px-4 lg:px-8">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white/90 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>

          <Link
            href={homeHref}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white/90 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            aria-label="Home"
          >
            <Home className="h-5 w-5" aria-hidden />
          </Link>

          {title ? (
            <span className="ml-1 truncate text-lg font-semibold tracking-tight text-white">{title}</span>
          ) : (
            <span className="ml-1 font-display truncate text-xl font-normal leading-none tracking-tight text-white">
              Staffly
            </span>
          )}

          <div className="ml-auto flex shrink-0 items-center">
            <button
              type="button"
              className="hidden h-11 w-11 items-center justify-center rounded-lg text-white/85 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:inline-flex"
              aria-label="Help"
            >
              <HelpCircle className="h-5 w-5" aria-hidden />
            </button>
            <NotificationBell />
          </div>
        </div>
      </header>

      {drawerOpen && (
        <HamburgerDrawer
          userName={userName}
          homeHref={homeHref}
          topLinks={topLinks}
          moreLinks={moreLinks}
          role={role}
          viewMode={viewMode}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </>
  );
}
