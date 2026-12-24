import type { Prisma } from "@prisma/client";
import { describeStaffingAudit, isStaffingAuditAction, type StaffingAuditEntry } from "@/lib/staffing/audit";
import type { LogKind } from "./entries";

/** `AuditLog` rows in plain words. PURE. */

const TITLE: Record<string, { kind: LogKind; title: string }> = {
  STAFF_CREATED: { kind: "staff", title: "Staff member added" },
  STAFF_UPDATED: { kind: "staff", title: "Staff record updated" },
  STAFF_DEACTIVATED: { kind: "staff", title: "Account deactivated" },
  STAFF_REACTIVATED: { kind: "staff", title: "Account reactivated" },
  STAFF_SENIORITY_UPLOADED: { kind: "staff", title: "Seniority hours updated" },
  STAFF_INVITE_CREATED: { kind: "staff", title: "Set-password link created" },
  STAFF_PASSWORD_SET: { kind: "staff", title: "Password set" },
  DEPARTMENT_CREATED: { kind: "staff", title: "Department added" },
  DEPARTMENT_UPDATED: { kind: "staff", title: "Department updated" },
  ROTATION_SAVED: { kind: "schedule", title: "Rotation saved" },
  ROTATION_REMOVED: { kind: "schedule", title: "Rotation removed" },
  SCHEDULE_DRAFT_DISCARDED: { kind: "schedule", title: "Draft schedule discarded" },
  SCHEDULE_PUBLISHED: { kind: "schedule", title: "Schedule published" },
};

function field(metadata: Prisma.JsonValue, key: string): Prisma.JsonValue | undefined {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata[key] : undefined;
}

/** The unit a row is about, for the unit filter: its target, or the one named in its details. */
export function auditDepartmentId(row: { targetType: string; targetId: string; metadata: Prisma.JsonValue }): string | null {
  if (row.targetType === "Department") return row.targetId;
  const id = field(row.metadata, "departmentId");
  return typeof id === "string" ? id : null;
}

export function describeAudit(
  row: { action: string; metadata: Prisma.JsonValue },
  /** The person or unit it was done to, and the unit a rotation is on. */
  names: { target: string | null; department: string | null }
): { kind: LogKind; title: string; details: string | null } {
  const target = names.target;
  if (isStaffingAuditAction(row.action)) {
    const line = describeStaffingAudit({ action: row.action, metadata: row.metadata } as unknown as StaffingAuditEntry);
    return { kind: "schedule", title: "Needed numbers changed", details: target ? `${target}. ${line}` : line };
  }
  const known = TITLE[row.action] ?? { kind: "staff" as const, title: row.action };
  const reason = field(row.metadata, "reason");
  const shifts = field(row.metadata, "shifts");
  const parts = [
    target,
    row.action.startsWith("ROTATION_") ? names.department : null,
    row.action === "SCHEDULE_PUBLISHED" && typeof shifts === "number" ? `${shifts} ${shifts === 1 ? "shift" : "shifts"}` : null,
    row.action === "STAFF_DEACTIVATED" && typeof reason === "string" && reason ? `reason: ${reason}` : null,
  ].filter(Boolean);
  return { ...known, details: parts.length > 0 ? parts.join(", ") : null };
}
