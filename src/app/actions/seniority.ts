"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import readXlsxFile from "read-excel-file/node";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  MAX_SENIORITY_HOURS,
  MAX_SENIORITY_ROWS,
  readSeniorityList,
  type SeniorityListResult,
  type SheetCell,
} from "@/lib/staff/seniority-list";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

/** Next caps a Server Action body at 1 MB; refuse a little below it with a real message. */
const MAX_FILE_BYTES = 900_000;

/**
 * Read an uploaded seniority list and say what it would change. Saves nothing:
 * the admin checks the result and then calls {@link saveSeniorityList}.
 */
export async function previewSeniorityList(form: FormData): Promise<SeniorityListResult> {
  await requireAuth("ADMIN");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose the seniority list first." };
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return { ok: false, error: "Upload an Excel .xlsx file. In Excel, use Save As and pick Excel Workbook." };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: "That file is too large. Save only the seniority list in its own workbook." };
  }

  let sheets: SheetCell[][][];
  try {
    const workbook = await readXlsxFile(Buffer.from(await file.arrayBuffer()));
    sheets = workbook.map((s) => s.data as SheetCell[][]);
  } catch {
    return { ok: false, error: "That file couldn't be opened. Check that it opens in Excel and isn't password protected." };
  }

  const staff = await db.user.findMany({
    where: { role: { in: ROSTER_ROLES } },
    select: { id: true, name: true, email: true, employeeId: true, seniorityHours: true, deactivatedAt: true },
  });
  const people = staff.map(({ deactivatedAt, ...s }) => ({ ...s, active: deactivatedAt === null }));

  // The first sheet that reads as a seniority list; if none does, the first sheet's reason.
  const results = sheets.map((rows) => readSeniorityList(rows, people));
  return results.find((r) => r.ok) ?? results[0] ?? { ok: false, error: "The workbook is empty." };
}

const saveSchema = z.object({
  fileName: z.string().max(255),
  entries: z
    .array(z.object({ userId: z.string().min(1).max(64), hours: z.number().min(0).max(MAX_SENIORITY_HOURS) }))
    .min(1)
    .max(MAX_SENIORITY_ROWS),
});

export type SaveSeniorityResult = { ok: true; changed: number } | { ok: false; error: string };

/**
 * Save the hours the admin confirmed. People not in `entries` keep theirs. One
 * audit row per person whose hours changed, in the same transaction.
 */
export async function saveSeniorityList(raw: unknown): Promise<SaveSeniorityResult> {
  const session = await requireAuth("ADMIN");
  const parsed = saveSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Something went wrong. Choose the file again." };
  const { fileName, entries } = parsed.data;

  const changed = await db.$transaction(async (tx) => {
    // One statement: the old value read and the write can't be split by another upload.
    // "updatedAt" moves too, so a staff record open in another tab reloads first.
    const rows = await tx.$queryRaw<{ id: string; hospitalId: string | null; before: number | null; after: number }[]>`
      UPDATE "User" u
      SET "seniorityHours" = v."hours", "updatedAt" = now() AT TIME ZONE 'UTC'
      FROM (
        SELECT old."id", old."seniorityHours" AS "before", e."hours"
        FROM "User" old
        JOIN unnest(
          ${entries.map((e) => e.userId)}::text[],
          ${entries.map((e) => e.hours)}::double precision[]
        ) AS e("id", "hours") ON e."id" = old."id"
        WHERE old."role"::text = ANY(${ROSTER_ROLES}::text[]) AND old."seniorityHours" IS DISTINCT FROM e."hours"
        ORDER BY old."id"
        FOR UPDATE OF old
      ) v
      WHERE u."id" = v."id"
      RETURNING u."id", u."hospitalId", v."before", v."hours" AS "after"`;
    if (rows.length > 0) {
      await tx.auditLog.createMany({
        data: rows.map((r) => ({
          actorId: session.user.id,
          action: "STAFF_SENIORITY_UPLOADED",
          targetType: "User",
          targetId: r.id,
          hospitalId: r.hospitalId,
          metadata: { fileName, before: r.before, after: r.after } satisfies Prisma.InputJsonValue,
        })),
      });
    }
    return rows.length;
  });

  revalidatePath("/admin/workers", "layout");
  return { ok: true, changed };
}
