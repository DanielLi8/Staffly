import { Prisma } from "@prisma/client";

/** Whether creating a shift failed only because its random `smsCode` was taken; try again with another. */
export function isSmsCodeClash(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const target = err.meta?.target;
  return Array.isArray(target) ? target.includes("smsCode") : String(target ?? "").includes("smsCode");
}
