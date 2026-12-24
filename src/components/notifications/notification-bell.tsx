"use client";

import { useState, useEffect, useRef } from "react";
import { Bell } from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import type { NotificationWithShift } from "@/types";
import { newShiftNotificationView } from "@/lib/new-shift-notification";
import Link from "next/link";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationWithShift[]>([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const unread = notifications.filter((n) => !n.read).length;

  async function fetchNotifications() {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications");
      const data = await res.json();
      // A 401 (session expired/switched) or any other error response comes
      // back as `{ error: string }`, not an array - never hand that to
      // `.filter()` below, which would crash the whole page.
      if (res.ok && Array.isArray(data)) setNotifications(data);
    } catch (_) {
    } finally {
      setLoading(false);
    }
  }

  async function markAllRead() {
    const ids = notifications.filter((n) => !n.read).map((n) => n.id);
    if (!ids.length) return;
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 30_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  function handleOpen() {
    setOpen((v) => !v);
    if (!open) markAllRead();
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={handleOpen}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg text-white/85 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute left-[calc(50%+2px)] top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-accent px-1 text-2xs font-bold leading-none text-white ring-2 ring-primary-700">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-lg">
          <div className="px-4 py-3 border-b border-neutral-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-800">Notifications</h2>
            {unread > 0 && (
              <button
                onClick={markAllRead}
                className="text-xs text-primary-600 hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>

          <ul className="max-h-80 overflow-y-auto divide-y divide-neutral-100">
            {loading && (
              <li className="px-4 py-8 text-center text-sm text-neutral-500">Loading…</li>
            )}
            {!loading && notifications.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-neutral-500">
                No notifications yet.
              </li>
            )}
            {!loading &&
              notifications.map((n) => (
                <li key={n.id}>
                  <NotificationItem notification={n} onClose={() => setOpen(false)} />
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The Shift Swap types carry no `shiftId` (a swap touches two shifts, so
 * there's no single one to deep-link to) and instead route to the surface
 * where the recipient can act: the target colleague's accept/reject panel
 * and the requester's own status both live on `/worker/schedule`; the
 * admin's approve/deny queue is `/admin/shift-swaps`.
 */
const ADMIN_SHIFT_TYPES: ReadonlySet<string> = new Set(["BID_SUBMITTED", "CALLOUT_ESCALATED", "CALLOUT_REMINDER"]);

function hrefForNotification(notification: NotificationWithShift): string {
  switch (notification.type) {
    case "SWAP_APPROVAL_NEEDED":
      return "/admin/shift-swaps";
    case "SWAP_REQUEST_RECEIVED":
    case "SWAP_REQUEST_ACCEPTED":
    case "SWAP_REQUEST_REJECTED":
    case "SWAP_APPROVED":
    case "SWAP_DENIED":
    case "SHIFT_SICK_CALL":
    case "SHIFT_TIME_CHANGED":
    case "SCHEDULE_POSTED":
      return "/worker/schedule";
    default:
      break;
  }
  if (!notification.shiftId) return "#";
  return ADMIN_SHIFT_TYPES.has(notification.type)
    ? `/admin/shifts/${notification.shiftId}`
    : `/worker/shifts/${notification.shiftId}`;
}

function NotificationItem({
  notification,
  onClose,
}: {
  notification: NotificationWithShift;
  onClose: () => void;
}) {
  // A callout notification follows its shift: once filled, cancelled or over
  // it stops offering the shift, says what happened instead, and links to the
  // open-shift list (or, for the winner, their schedule) rather than a bid page
  // that can no longer take a bid.
  const stale =
    notification.type === "NEW_SHIFT" && notification.shift
      ? newShiftNotificationView(notification.shift)
      : null;
  const closed = stale && !stale.open ? stale : null;

  return (
    <Link
      href={closed ? (notification.shift?.assignedToViewer ? "/worker/schedule" : "/worker/shifts") : hrefForNotification(notification)}
      onClick={onClose}
      className={cn(
        "block px-4 py-3 hover:bg-neutral-50 transition-colors",
        !notification.read && "bg-primary-50"
      )}
    >
      <div className="flex items-start gap-2">
        {!notification.read && (
          <span className="mt-1.5 w-2 h-2 rounded-full bg-primary-500 flex-shrink-0" aria-hidden="true" />
        )}
        <div className={cn("flex-1 min-w-0", notification.read && "pl-4")}>
          <p className="text-sm font-medium text-neutral-800">{closed ? closed.title : notification.title}</p>
          {closed ? (
            <p className="text-xs text-neutral-500 mt-0.5 line-clamp-2">
              {notification.shift?.title}. {closed.note}
            </p>
          ) : (
            // A denial ends with the manager's reason, which is shown nowhere else to staff: never cut it.
            <p
              className={cn(
                "text-xs text-neutral-500 mt-0.5",
                notification.type === "SWAP_DENIED" ? "whitespace-pre-line break-words" : "line-clamp-2"
              )}
            >
              {notification.message}
            </p>
          )}
          <p className="text-xs text-neutral-500 mt-1">{formatRelative(notification.createdAt)}</p>
        </div>
      </div>
    </Link>
  );
}
