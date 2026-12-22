-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('STRAIGHT', 'OVERTIME');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "seniorityHours" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "ShiftBid" ADD COLUMN "straightTimeAgreedAt" TIMESTAMP(3),
ADD COLUMN "awardedPayType" "PayType";
