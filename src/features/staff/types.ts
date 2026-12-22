import type { Role } from "@prisma/client";
import type { StaffStatus } from "@/lib/staff/accounts";

/** One row of the Staff page list, already shaped server-side (no password hash crosses over). */
export interface StaffRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  employeeId: string | null;
  position: string | null;
  isTeamLead: boolean;
  bidCount: number;
  assignedCount: number;
  status: StaffStatus;
  memberships: { departmentId: string; code: string; name: string; title: string }[];
}

export interface DepartmentRow {
  id: string;
  name: string;
  code: string;
  wing: string | null;
  iconKey: string;
  memberCount: number;
}

export interface DepartmentChoice {
  id: string;
  name: string;
  code: string;
}
