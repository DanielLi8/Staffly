-- CreateEnum
CREATE TYPE "PhoneCallResult" AS ENUM ('NO_ANSWER', 'LEFT_MESSAGE', 'SAID_YES', 'SAID_NO', 'WILL_CALL_BACK', 'OTHER');

-- CreateTable
CREATE TABLE "PhoneCall" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "shiftId" TEXT,
    "recordedById" TEXT NOT NULL,
    "result" "PhoneCallResult" NOT NULL,
    "note" TEXT,
    "calledAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhoneCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PhoneCall_calledAt_idx" ON "PhoneCall"("calledAt");

-- CreateIndex
CREATE INDEX "PhoneCall_shiftId_idx" ON "PhoneCall"("shiftId");

-- CreateIndex
CREATE INDEX "PhoneCall_staffId_idx" ON "PhoneCall"("staffId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "ShiftActivity_createdAt_idx" ON "ShiftActivity"("createdAt");

-- AddForeignKey
ALTER TABLE "PhoneCall" ADD CONSTRAINT "PhoneCall_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneCall" ADD CONSTRAINT "PhoneCall_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneCall" ADD CONSTRAINT "PhoneCall_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

