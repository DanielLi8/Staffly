import { describe, expect, it } from "vitest";
import type { Role } from "@prisma/client";
import { canManageShifts, canViewLocationSchedule, draftViewerDepartmentWhere, managedDepartmentWhere, shiftReadScope } from "@/lib/authz";
import { portalAccepts } from "@/lib/roles/access-role";
import { validateStaffInput, STAFF_MESSAGES, type StaffFormInput } from "@/lib/staff/validation";

describe("manager and unit clerk scope", () => {
  it("only schedulers and managers change shifts", () => {
    const allowed = (["ADMIN", "MANAGER", "UNIT_CLERK", "STAFF"] as Role[]).filter(canManageShifts);
    expect(allowed).toEqual(["ADMIN", "MANAGER"]);
  });

  it("a manager's units are their memberships; a clerk or nurse manages none", () => {
    expect(managedDepartmentWhere({ id: "a", role: "ADMIN" })).toEqual({});
    expect(managedDepartmentWhere({ id: "m", role: "MANAGER" })).toEqual({ memberships: { some: { userId: "m" } } });
    expect(managedDepartmentWhere({ id: "c", role: "UNIT_CLERK" })).toEqual({ id: "__none__" });
    expect(managedDepartmentWhere({ id: "s", role: "STAFF" })).toEqual({ id: "__none__" });
  });

  it("a draft schedule opens for a clerk's or manager's own units, never for a nurse", () => {
    expect(draftViewerDepartmentWhere({ id: "a", role: "ADMIN" })).toEqual({});
    expect(draftViewerDepartmentWhere({ id: "m", role: "MANAGER" })).toEqual({ memberships: { some: { userId: "m" } } });
    expect(draftViewerDepartmentWhere({ id: "c", role: "UNIT_CLERK" })).toEqual({ memberships: { some: { userId: "c" } } });
    expect(draftViewerDepartmentWhere({ id: "s", role: "STAFF" })).toEqual({ id: "__none__" });
  });

  it("a clerk reads the same shifts a nurse does, and only their own unit's schedule", () => {
    const clerk = { id: "c", role: "UNIT_CLERK" } as const;
    expect(shiftReadScope(clerk)).toEqual(shiftReadScope({ id: "c", role: "STAFF" }));
    expect(canViewLocationSchedule(clerk, "ER", ["ER"])).toBe(true);
    expect(canViewLocationSchedule(clerk, "ICU", ["ER"])).toBe(false);
    expect(canViewLocationSchedule(clerk, "ER")).toBe(false);
  });
});

describe("portalAccepts", () => {
  it("matches the sign-in portal to the role, and lets a clerk use either", () => {
    expect(portalAccepts("ADMIN", "MANAGER")).toBe(true);
    expect(portalAccepts("STAFF", "MANAGER")).toBe(false);
    expect(portalAccepts("ADMIN", "STAFF")).toBe(false);
    expect(portalAccepts("STAFF", "ADMIN")).toBe(false);
    expect(portalAccepts("STAFF", "UNIT_CLERK")).toBe(true);
    expect(portalAccepts("ADMIN", "UNIT_CLERK")).toBe(true);
    expect(portalAccepts("anything", "UNIT_CLERK")).toBe(false);
  });
});

describe("validateStaffInput for a manager or clerk", () => {
  const input: StaffFormInput = {
    name: "Elena Rossi",
    email: "e@hospital.ca",
    employeeId: "",
    position: "Registered Nurse",
    primaryDepartmentId: "",
    hireDate: "",
    seniorityRank: "3",
    phone: "",
    isTeamLead: true,
    memberships: [{ departmentId: "ER", title: "Manager" }],
  };

  it("stores no position, seniority or Team Lead tag", () => {
    const result = validateStaffInput(input, { requireEmail: true, accessRole: "MANAGER" });
    expect(result).toMatchObject({ ok: true, record: { position: null, seniorityRank: null, isTeamLead: false } });
  });

  it("gives a clerk the Unit Clerk position whatever was sent, with their seniority but no Team Lead tag", () => {
    const result = validateStaffInput(input, { requireEmail: true, accessRole: "UNIT_CLERK" });
    expect(result).toMatchObject({ ok: true, record: { position: "Unit Clerk", seniorityRank: 3, isTeamLead: false } });
  });

  it("refuses the Unit Clerk position on a nurse or aide account", () => {
    const result = validateStaffInput({ ...input, position: "Unit Clerk" }, { requireEmail: true, accessRole: "STAFF" });
    expect(result).toEqual({ ok: false, fieldErrors: { position: STAFF_MESSAGES.positionIsClerk } });
  });

  it("needs at least one unit, since that is all they can open", () => {
    const result = validateStaffInput({ ...input, memberships: [] }, { requireEmail: true, accessRole: "UNIT_CLERK" });
    expect(result).toEqual({ ok: false, fieldErrors: { memberships: STAFF_MESSAGES.membershipRequired } });
  });
});
