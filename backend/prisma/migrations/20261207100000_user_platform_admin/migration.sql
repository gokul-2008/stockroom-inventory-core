-- Platform super admin flag on User. PENDING TEAM REVIEW: not agreed yet.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false;

