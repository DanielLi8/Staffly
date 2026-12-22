-- Unit clerks work shifts now, and shifts, swaps and callouts match on position.
UPDATE "User" SET "position" = 'Unit Clerk' WHERE "role" = 'UNIT_CLERK';
