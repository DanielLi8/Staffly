import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canManageShifts } from "@/lib/authz";
import { listDecidedShiftSwaps, listPendingShiftSwapApprovals } from "@/app/actions/shift-swap-approvals";
import { AdminApprovalsList } from "@/features/shift-swap/admin-approvals-list";
import { DecidedSwapsList } from "@/features/shift-swap/decided-swaps-list";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const metadata = { title: "Shift Swaps – Staffly" };

export default async function AdminShiftSwapsPage({ searchParams }: { searchParams: { view?: string } }) {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");

  const showDecided = searchParams.view === "decided";
  const [pending, decided] = await Promise.all([
    listPendingShiftSwapApprovals(),
    showDecided ? listDecidedShiftSwaps() : null,
  ]);

  const tabs = [
    { href: "/admin/shift-swaps", label: `To decide (${pending.length})`, active: !showDecided },
    { href: "/admin/shift-swaps?view=decided", label: "Decided", active: showDecided },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Shift Swaps</h1>
        <p className="text-sm text-neutral-500 mt-0.5">
          Swaps and giveaways a colleague has accepted. Shifts change hands only when you approve.
        </p>
      </div>

      <nav className="flex gap-1 border-b border-neutral-200" aria-label="Shift swap requests">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
              tab.active
                ? "border-primary-600 text-primary-700"
                : "border-transparent text-neutral-500 hover:text-neutral-700"
            )}
            aria-current={tab.active ? "page" : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {decided ? (
        <Card>
          <CardContent className="pt-5">
            <DecidedSwapsList requests={decided} />
          </CardContent>
        </Card>
      ) : (
        <AdminApprovalsList requests={pending} />
      )}
    </div>
  );
}
