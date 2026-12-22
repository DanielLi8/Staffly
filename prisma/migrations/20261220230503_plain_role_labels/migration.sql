-- One name per role: "Registered Nurse", never "Registered Nurse (RN)".
-- The shift form used to store the role with a trailing abbreviation while
-- seeded shifts and every User.position used the plain name, so the same role
-- read two ways across the app. Data only; no schema change. The title embeds
-- the role at its end ("<Department> (<code>) – <role>"), so it is rewritten
-- with it. Matches canonicalRoleLabel in src/lib/shifts/roles.ts.
UPDATE "Shift"
SET
  "title" = CASE
    WHEN right("title", length("roleNeeded")) = "roleNeeded"
      THEN left("title", length("title") - length("roleNeeded"))
        || regexp_replace("roleNeeded", '\s*\([A-Za-z]{1,8}\)\s*$', '')
    ELSE "title"
  END,
  "roleNeeded" = regexp_replace("roleNeeded", '\s*\([A-Za-z]{1,8}\)\s*$', '')
WHERE "roleNeeded" ~ '\s*\([A-Za-z]{1,8}\)\s*$';

-- Stored notification text quotes the old shift title; fold the three labels
-- the form ever offered so the bell matches the rest of the app.
UPDATE "Notification"
SET "message" = replace(replace(replace("message",
  'Registered Nurse (RN)', 'Registered Nurse'),
  'Registered Practical Nurse (RPN)', 'Registered Practical Nurse'),
  'Certified Nursing Assistant (CNA)', 'Certified Nursing Assistant')
WHERE "message" LIKE '%(RN)%' OR "message" LIKE '%(RPN)%' OR "message" LIKE '%(CNA)%';
