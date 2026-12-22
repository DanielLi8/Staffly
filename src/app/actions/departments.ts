"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { DEPARTMENT_ICON_KEYS } from "@/lib/department-icons";
import {
  DEPARTMENT_MESSAGES,
  validateDepartmentInput,
  type DepartmentFieldErrors,
} from "@/lib/departments/validation";

/**
 * The department list on the Staff page (`/admin/workers`): add a department
 * or edit its name, code, wing and icon. ADMIN-only. Departments are never
 * deleted here - shifts, availability and memberships reference them.
 * Validation and races come back typed, never thrown.
 */

export type DepartmentActionResult =
  | { ok: true; id: string }
  | { ok: false; fieldErrors: DepartmentFieldErrors; formError?: string };

const formSchema = z.object({
  name: z.string(),
  code: z.string(),
  wing: z.string(),
  iconKey: z.string(),
});

const INVALID_REQUEST: DepartmentActionResult = {
  ok: false,
  fieldErrors: {},
  formError: "Something in the form couldn't be read. Reload the page and try again.",
};

function codeTaken(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

function revalidateDepartments() {
  revalidatePath("/admin/workers", "layout");
  revalidatePath("/admin/schedule");
  revalidatePath("/admin/shifts/new");
}

export async function createDepartment(raw: unknown): Promise<DepartmentActionResult> {
  const session = await requireAuth("ADMIN");
  const parsed = formSchema.safeParse(raw);
  if (!parsed.success) return INVALID_REQUEST;
  const validation = validateDepartmentInput(parsed.data, DEPARTMENT_ICON_KEYS);
  if (!validation.ok) return { ok: false, fieldErrors: validation.fieldErrors };
  const record = validation.record;

  if (await db.department.findUnique({ where: { code: record.code }, select: { id: true } })) {
    return { ok: false, fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken } };
  }

  const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { hospitalId: true } });
  try {
    const created = await db.$transaction(async (tx) => {
      const last = await tx.department.aggregate({ _max: { sortOrder: true } });
      const department = await tx.department.create({
        data: { ...record, sortOrder: (last._max.sortOrder ?? 0) + 1, hospitalId: actor?.hospitalId ?? null },
        select: { id: true },
      });
      await writeAudit(tx, {
        actorId: session.user.id,
        action: "DEPARTMENT_CREATED",
        targetType: "Department",
        targetId: department.id,
        hospitalId: actor?.hospitalId,
        metadata: { ...record },
      });
      return department;
    });
    revalidateDepartments();
    return { ok: true, id: created.id };
  } catch (err) {
    if (codeTaken(err)) return { ok: false, fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken } };
    throw err;
  }
}

const expectedSchema = z.object({
  name: z.string(),
  code: z.string(),
  wing: z.string().nullable(),
  iconKey: z.string(),
});

/**
 * Edit a department. Conditional on the values the form was opened with
 * (`expected`), so of two admins editing the same department the second is
 * told who changed it instead of silently overwriting them.
 */
export async function updateDepartment(
  departmentId: unknown,
  raw: unknown,
  expected: unknown
): Promise<DepartmentActionResult> {
  const session = await requireAuth("ADMIN");
  const parsed = formSchema.safeParse(raw);
  const was = expectedSchema.safeParse(expected);
  if (typeof departmentId !== "string" || !departmentId || !parsed.success || !was.success) return INVALID_REQUEST;
  const validation = validateDepartmentInput(parsed.data, DEPARTMENT_ICON_KEYS);
  if (!validation.ok) return { ok: false, fieldErrors: validation.fieldErrors };
  const record = validation.record;

  const existing = await db.department.findUnique({ where: { id: departmentId }, select: { hospitalId: true } });
  if (!existing) return { ok: false, fieldErrors: {}, formError: "This department no longer exists." };

  const clash = await db.department.findFirst({
    where: { code: record.code, id: { not: departmentId } },
    select: { id: true },
  });
  if (clash) return { ok: false, fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken } };

  let outcome;
  try {
    outcome = await guardedTransaction<void, "CHANGED">(async (tx) => {
      const won = await tx.department.updateMany({ where: { id: departmentId, ...was.data }, data: record });
      if (won.count !== 1) throw new Rollback("CHANGED");
      await writeAudit(tx, {
        actorId: session.user.id,
        action: "DEPARTMENT_UPDATED",
        targetType: "Department",
        targetId: departmentId,
        hospitalId: existing.hospitalId,
        metadata: { ...record },
      });
    });
  } catch (err) {
    if (codeTaken(err)) return { ok: false, fieldErrors: { code: DEPARTMENT_MESSAGES.codeTaken } };
    throw err;
  }
  if (!outcome.ok) return { ok: false, fieldErrors: {}, formError: await describeDepartmentChange(departmentId) };

  revalidateDepartments();
  return { ok: true, id: departmentId };
}

/** The losing editor's message: who changed the department, and to what. */
async function describeDepartmentChange(departmentId: string): Promise<string> {
  const now = await db.department.findUnique({ where: { id: departmentId }, select: { name: true, code: true } });
  if (!now) return "This department no longer exists.";
  const last = await db.auditLog.findFirst({
    where: { targetType: "Department", targetId: departmentId, action: "DEPARTMENT_UPDATED" },
    orderBy: { createdAt: "desc" },
    select: { actorId: true },
  });
  const actor = last ? await db.user.findUnique({ where: { id: last.actorId }, select: { name: true } }) : null;
  return `${actor?.name ?? "Someone else"} just changed this department to ${now.name} (${now.code}). Your edit wasn't saved: check the form and save again, or cancel.`;
}
