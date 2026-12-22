-- Why a manager denied a swap or giveaway. Null for approvals and for denials made before reasons were asked for.
ALTER TABLE "ShiftSwapRequest" ADD COLUMN "denialReason" TEXT;
