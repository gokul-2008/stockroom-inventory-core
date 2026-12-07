-- Password hash for login (nullable: existing users have no password yet). PENDING TEAM REVIEW: not agreed yet.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passwordHash" TEXT;

