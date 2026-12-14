-- CreateEnum
CREATE TYPE "GoalCompletionSource" AS ENUM ('AUTO', 'MANUAL', 'LEGACY');

-- DropForeignKey
ALTER TABLE "LearningSession" DROP CONSTRAINT "LearningSession_skillId_fkey";

-- AlterTable: LearningSession
ALTER TABLE "LearningSession"
    ALTER COLUMN "skillId" DROP NOT NULL,
    ADD COLUMN "roadmapId" TEXT,
    ADD COLUMN "clientSessionId" TEXT;

-- AddForeignKey
ALTER TABLE "LearningSession" ADD CONSTRAINT "LearningSession_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "Skill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningSession" ADD CONSTRAINT "LearningSession_roadmapId_fkey" FOREIGN KEY ("roadmapId") REFERENCES "Roadmap"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill LearningSession.roadmapId for valid same-user skill associations
UPDATE "LearningSession" ls
SET "roadmapId" = c."roadmapId"
FROM "Skill" s
JOIN "Category" c ON s."categoryId" = c."id"
JOIN "Roadmap" r ON c."roadmapId" = r."id"
WHERE ls."skillId" = s."id"
  AND ls."userId" = r."userId"
  AND ls."roadmapId" IS NULL;

-- AlterTable: Goal
ALTER TABLE "Goal"
    ADD COLUMN "baselineValue" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "completionSource" "GoalCompletionSource";

-- Preserve all legacy COMPLETED goals from automatic demotion
UPDATE "Goal"
SET "completionSource" = 'LEGACY'
WHERE "status" = 'COMPLETED';

-- Initialize baselineValue for existing DURATION goals (negative legacy baselines allowed)
UPDATE "Goal" g
SET "baselineValue" = g."currentValue" - COALESCE((
    SELECT SUM(ls."durationMinutes")
    FROM "LearningSession" ls
    WHERE ls."userId" = g."userId"
      AND ls."startedAt" >= g."createdAt"
      AND (g."roadmapId" IS NULL OR ls."roadmapId" = g."roadmapId")
), 0)
WHERE g."type" = 'DURATION';

-- CreateIndex
CREATE UNIQUE INDEX "LearningSession_userId_clientSessionId_key" ON "LearningSession"("userId", "clientSessionId");

-- CreateIndex
CREATE INDEX "LearningSession_userId_startedAt_idx" ON "LearningSession"("userId", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "LearningSession_roadmapId_startedAt_idx" ON "LearningSession"("roadmapId", "startedAt");

-- CreateIndex
CREATE INDEX "LearningSession_skillId_idx" ON "LearningSession"("skillId");
