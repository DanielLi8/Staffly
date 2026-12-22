import { db } from "@/lib/db";
import { AuthorizationError, managedDepartmentWhere, type Actor } from "@/lib/authz";

/**
 * Whether `actor` may change shifts in this unit: a staffing scheduler (ADMIN)
 * anywhere, a MANAGER in the units they are a member of, nobody else. The
 * DB-touching half of {@link managedDepartmentWhere}, kept out of the pure
 * `@/lib/authz` like `staff-departments.ts`.
 */
export async function managesDepartment(actor: Actor, departmentId: string): Promise<boolean> {
  if (actor.role === "ADMIN") return true;
  if (actor.role !== "MANAGER") return false;
  const found = await db.department.count({ where: { AND: [{ id: departmentId }, managedDepartmentWhere(actor)] } });
  return found > 0;
}

/** Throws FORBIDDEN unless {@link managesDepartment}. For server actions, whose pages never offer another unit. */
export async function requireManagedDepartment(actor: Actor, departmentId: string): Promise<void> {
  if (!(await managesDepartment(actor, departmentId))) throw new AuthorizationError();
}
