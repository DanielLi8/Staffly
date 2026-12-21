-- Set-password links for staff an admin adds (they start with no password).
-- Only a SHA-256 of the token is stored; it is cleared when used or replaced.
ALTER TABLE "User" ADD COLUMN     "inviteExpiresAt" TIMESTAMP(3),
ADD COLUMN     "inviteTokenHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_inviteTokenHash_key" ON "User"("inviteTokenHash");
