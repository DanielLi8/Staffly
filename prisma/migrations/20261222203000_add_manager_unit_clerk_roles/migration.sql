-- Two new access roles. Additive: no existing row changes.
-- MANAGER adds, edits and removes shifts and approves swaps in their own units.
-- UNIT_CLERK reads the schedule of their own units. Units = DepartmentMembership.
ALTER TYPE "Role" ADD VALUE 'MANAGER';
ALTER TYPE "Role" ADD VALUE 'UNIT_CLERK';
