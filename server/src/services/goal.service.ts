import { GoalCompletionSource, GoalStatus, Prisma } from '@prisma/client';

interface LockedGoalRow {
  id: string;
  roadmapId: string | null;
  targetValue: number;
  currentValue: number;
  baselineValue: number;
  status: GoalStatus;
  completionSource: GoalCompletionSource | null;
  createdAt: Date;
}

function resolveReconciledStatus(
  newValue: number,
  targetValue: number,
  currentStatus: GoalStatus,
  completionSource: GoalCompletionSource | null
): { status: GoalStatus; completionSource: GoalCompletionSource | null } {
  if (currentStatus === 'FAILED') {
    return { status: 'FAILED', completionSource };
  }
  if (
    currentStatus === 'COMPLETED' &&
    (completionSource === 'MANUAL' || completionSource === 'LEGACY')
  ) {
    return { status: 'COMPLETED', completionSource };
  }
  if (newValue >= targetValue) {
    return { status: 'COMPLETED', completionSource: 'AUTO' };
  }
  return { status: 'ACTIVE', completionSource: null };
}

/**
 * Reconciles all non-FAILED DURATION goals for a user whose scope matches
 * global (roadmapId IS NULL) or any of the provided roadmapIds.
 * Must be called inside a Prisma interactive transaction.
 */
export async function reconcileDurationGoals(
  tx: Prisma.TransactionClient,
  userId: string,
  affectedRoadmapIds: Array<string | null | undefined>
): Promise<void> {
  const uniqueRoadmapIds = Array.from(
    new Set(affectedRoadmapIds.filter((id): id is string => Boolean(id)))
  );

  const roadmapFilterSql =
    uniqueRoadmapIds.length > 0
      ? Prisma.sql`AND ("roadmapId" IS NULL OR "roadmapId" IN (${Prisma.join(uniqueRoadmapIds)}))`
      : Prisma.sql`AND "roadmapId" IS NULL`;

  const lockedGoals = await tx.$queryRaw<LockedGoalRow[]>(Prisma.sql`
    SELECT "id", "roadmapId", "targetValue", "currentValue", "baselineValue", "status", "completionSource", "createdAt"
    FROM "Goal"
    WHERE "userId" = ${userId}
      AND "type" = 'DURATION'
      AND "status" <> 'FAILED'
      ${roadmapFilterSql}
    ORDER BY "id" ASC
    FOR UPDATE
  `);

  for (const goal of lockedGoals) {
    const agg = await tx.learningSession.aggregate({
      where: {
        userId,
        startedAt: { gte: goal.createdAt },
        ...(goal.roadmapId ? { roadmapId: goal.roadmapId } : {}),
      },
      _sum: { durationMinutes: true },
    });

    const qualifyingMinutes = agg._sum.durationMinutes ?? 0;
    const newCurrent = Math.max(0, goal.baselineValue + qualifyingMinutes);
    const next = resolveReconciledStatus(
      newCurrent,
      goal.targetValue,
      goal.status,
      goal.completionSource
    );

    await tx.goal.update({
      where: { id: goal.id },
      data: {
        currentValue: newCurrent,
        status: next.status,
        completionSource: next.completionSource,
      },
    });
  }
}

/**
 * Applies a relative delta (+1 or -1) to all matching non-FAILED COUNT goals
 * inside a transaction with deterministic row-level locking (ORDER BY id ASC).
 */
export async function reconcileCountGoalsForSkillTransition(
  tx: Prisma.TransactionClient,
  userId: string,
  roadmapId: string,
  delta: 1 | -1
): Promise<void> {
  const lockedGoals = await tx.$queryRaw<LockedGoalRow[]>(Prisma.sql`
    SELECT "id", "roadmapId", "targetValue", "currentValue", "baselineValue", "status", "completionSource", "createdAt"
    FROM "Goal"
    WHERE "userId" = ${userId}
      AND "type" = 'COUNT'
      AND "status" <> 'FAILED'
      AND ("roadmapId" IS NULL OR "roadmapId" = ${roadmapId})
    ORDER BY "id" ASC
    FOR UPDATE
  `);

  for (const goal of lockedGoals) {
    const newCurrent = Math.max(0, goal.currentValue + delta);
    const next = resolveReconciledStatus(
      newCurrent,
      goal.targetValue,
      goal.status,
      goal.completionSource
    );

    await tx.goal.update({
      where: { id: goal.id },
      data: {
        currentValue: newCurrent,
        status: next.status,
        completionSource: next.completionSource,
      },
    });
  }
}
