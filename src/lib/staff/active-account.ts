import type { Prisma } from "@prisma/client";

/**
 * Lock the person's `User` row FOR SHARE inside `tx` and say whether the
 * account is still active (exists, not deactivated).
 *
 * Every write that hands a person a shift or a bid calls this first:
 * `assignWorker`, `submitBid` and swap approval. Deactivation updates the same
 * row (an exclusive lock) before it looks for that person's shifts and bids,
 * so the two serialize: either the award/bid commits first and deactivation
 * then sees it (and reopens / withdraws it), or deactivation commits first and
 * this returns false. Without it, an award racing a deactivation could leave a
 * deactivated person holding a future shift.
 *
 * Lock order is schedule lock (`lockSchedules`), then User, then Shift on every one of those paths, so they can't
 * deadlock with each other.
 */
export async function lockActiveAccount(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} AND "deactivatedAt" IS NULL FOR SHARE`;
  return rows.length === 1;
}
