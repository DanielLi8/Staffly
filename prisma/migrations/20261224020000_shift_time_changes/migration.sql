-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'SHIFT_TIME_CHANGED';

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN     "coversHoursOfId" TEXT;

-- CreateIndex
CREATE INDEX "Shift_coversHoursOfId_idx" ON "Shift"("coversHoursOfId");

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_coversHoursOfId_fkey" FOREIGN KEY ("coversHoursOfId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

