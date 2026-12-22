-- One aide role: "Personal Support Worker" and "Certified Nursing Assistant"
-- become "Healthcare Aide" (Wei, 2026-12-22). Data only. The StaffingRole enum
-- keeps its internal value PSW, so code already running is not broken by this.
-- Matches ROLE_ALIASES in src/lib/shifts/role-match.ts.
UPDATE "User" SET "position" = 'Healthcare Aide'
WHERE lower(regexp_replace(trim("position"), '\s*\([^)]*\)\s*$', ''))
  IN ('personal support worker', 'psw', 'certified nursing assistant', 'cna', 'health care aide', 'healthcare aide', 'hca');

-- The title embeds the role, so it is rewritten with it.
UPDATE "Shift"
SET
  "title" = regexp_replace("title", '(Personal Support Worker|Certified Nursing Assistant)(\s*\((PSW|CNA)\))?', 'Healthcare Aide', 'gi'),
  "roleNeeded" = 'Healthcare Aide'
WHERE lower(regexp_replace(trim("roleNeeded"), '\s*\([^)]*\)\s*$', ''))
  IN ('personal support worker', 'psw', 'certified nursing assistant', 'cna', 'health care aide', 'healthcare aide', 'hca');

-- Roster titles default to the position's short code.
UPDATE "DepartmentMembership"
SET "title" = regexp_replace("title", '\m(PSW|CNA)\M', 'HCA', 'g')
WHERE "title" ~ '\m(PSW|CNA)\M';
UPDATE "DepartmentMembership"
SET "title" = regexp_replace("title", '(Personal Support Worker|Certified Nursing Assistant)', 'Healthcare Aide', 'gi')
WHERE "title" ~* '(Personal Support Worker|Certified Nursing Assistant)';

-- Stored notification text quotes the old names.
UPDATE "Notification"
SET "message" = regexp_replace("message", '(Personal Support Worker|Certified Nursing Assistant)(\s*\((PSW|CNA)\))?', 'Healthcare Aide', 'gi')
WHERE "message" ~* '(Personal Support Worker|Certified Nursing Assistant)';
