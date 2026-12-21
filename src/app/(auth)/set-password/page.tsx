import Link from "next/link";
import { db } from "@/lib/db";
import { hashInviteToken, inviteUsable } from "@/lib/staff/invite";
import { SetPasswordForm } from "@/features/auth/set-password-form";

export const metadata = { title: "Set Your Password – Staffly" };

/**
 * Where a set-password link lands (see `src/lib/staff/invite.ts`). Public:
 * the token is the credential, and the action re-checks it on submit.
 */
export default async function SetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
  const token = typeof searchParams.token === "string" ? searchParams.token : "";
  const user = token
    ? await db.user.findUnique({
        where: { inviteTokenHash: hashInviteToken(token) },
        select: { name: true, email: true, role: true, password: true, deactivatedAt: true, inviteExpiresAt: true },
      })
    : null;
  const usable = inviteUsable(user, new Date());

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-staffly-bg px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-700 shadow-card">
            <span className="text-2xl font-bold text-white">+</span>
          </div>
          <h1 className="font-display text-3xl font-normal text-primary-900">Staffly</h1>
          <p className="mt-2 text-sm text-neutral-500">{usable ? "Set your password" : "Secure internal access"}</p>
        </div>

        <div className="card-base p-8 shadow-card">
          {usable && user ? (
            <SetPasswordForm token={token} name={user.name} email={user.email} />
          ) : (
            <div className="space-y-4">
              <h2 className="section-title">This link doesn&apos;t work anymore</h2>
              <p className="text-sm text-neutral-600">
                Set-password links work once and expire after 7 days. Ask your manager or the staffing office for a
                new one. If you already set your password, sign in with it.
              </p>
              <Link
                href="/login"
                className="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary-700 px-4 text-sm font-medium text-white transition-colors hover:bg-primary-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
              >
                Go to sign in
              </Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
