-- CreateEnum
CREATE TYPE "SchedulePlanStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'SCHEDULE_POSTED';

-- CreateTable
CREATE TABLE "StaffRotation" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "weeks" INTEGER NOT NULL DEFAULT 6,
    "startsOn" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffRotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffRotationDay" (
    "id" TEXT NOT NULL,
    "rotationId" TEXT NOT NULL,
    "dayIndex" INTEGER NOT NULL,
    "templateId" TEXT NOT NULL,

    CONSTRAINT "StaffRotationDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulePlan" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "firstMonth" TEXT NOT NULL,
    "lastMonth" TEXT NOT NULL,
    "status" "SchedulePlanStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlannedShift" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "fromRotation" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlannedShift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StaffRotation_userId_idx" ON "StaffRotation"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRotation_departmentId_userId_key" ON "StaffRotation"("departmentId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRotationDay_rotationId_dayIndex_key" ON "StaffRotationDay"("rotationId", "dayIndex");

-- CreateIndex
CREATE INDEX "SchedulePlan_departmentId_status_idx" ON "SchedulePlan"("departmentId", "status");

-- CreateIndex
CREATE INDEX "PlannedShift_userId_date_idx" ON "PlannedShift"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "PlannedShift_planId_userId_date_key" ON "PlannedShift"("planId", "userId", "date");

-- AddForeignKey
ALTER TABLE "StaffRotation" ADD CONSTRAINT "StaffRotation_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRotation" ADD CONSTRAINT "StaffRotation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRotationDay" ADD CONSTRAINT "StaffRotationDay_rotationId_fkey" FOREIGN KEY ("rotationId") REFERENCES "StaffRotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRotationDay" ADD CONSTRAINT "StaffRotationDay_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ShiftTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulePlan" ADD CONSTRAINT "SchedulePlan_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlannedShift" ADD CONSTRAINT "PlannedShift_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SchedulePlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlannedShift" ADD CONSTRAINT "PlannedShift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlannedShift" ADD CONSTRAINT "PlannedShift_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ShiftTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

