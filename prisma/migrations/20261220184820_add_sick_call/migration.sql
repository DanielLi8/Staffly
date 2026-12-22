-- CreateEnum
CREATE TYPE "SickCallStatus" AS ENUM ('PENDING', 'COVER_POSTED', 'LEFT_UNCOVERED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'SHIFT_SICK_CALL';

-- AlterEnum
ALTER TYPE "ShiftStatus" ADD VALUE 'SICK_CALL';

-- CreateTable
CREATE TABLE "SickCall" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "note" TEXT,
    "status" "SickCallStatus" NOT NULL DEFAULT 'PENDING',
    "coverShiftId" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SickCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SickCall_shiftId_key" ON "SickCall"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "SickCall_coverShiftId_key" ON "SickCall"("coverShiftId");

-- CreateIndex
CREATE INDEX "SickCall_workerId_idx" ON "SickCall"("workerId");

-- CreateIndex
CREATE INDEX "SickCall_status_idx" ON "SickCall"("status");

-- AddForeignKey
ALTER TABLE "SickCall" ADD CONSTRAINT "SickCall_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SickCall" ADD CONSTRAINT "SickCall_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SickCall" ADD CONSTRAINT "SickCall_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SickCall" ADD CONSTRAINT "SickCall_coverShiftId_fkey" FOREIGN KEY ("coverShiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SickCall" ADD CONSTRAINT "SickCall_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
