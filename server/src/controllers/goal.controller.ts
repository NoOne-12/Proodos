import { Request, Response, NextFunction } from 'express';
import { GoalCompletionSource, GoalStatus, GoalType, Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { z } from 'zod';
import { AppError } from '../utils/errors';

const goalSchema = z.object({
  roadmapId: z.string().uuid().optional().nullable(),
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional().nullable(),
  type: z.enum(['DEADLINE', 'DURATION', 'COUNT']),
  targetValue: z.number().min(1, 'Target value must be at least 1'),
  currentValue: z.number().min(0).default(0),
  deadline: z.string().optional().nullable().transform((str) => (str ? new Date(str) : undefined)),
  status: z.enum(['ACTIVE', 'COMPLETED', 'FAILED']).default('ACTIVE'),
});

const goalUpdateSchema = goalSchema.partial().extend({
  incrementBy: z.number().int().optional(),
});

export const getGoals = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const goals = await prisma.goal.findMany({
      where: { userId },
      include: {
        roadmap: {
          select: { id: true, title: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: goals });
  } catch (error) {
    next(error);
  }
};

export const createGoal = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const data = goalSchema.parse(req.body);

    if (data.roadmapId) {
      const roadmap = await prisma.roadmap.findFirst({ where: { id: data.roadmapId, userId } });
      if (!roadmap) throw new AppError('Roadmap not found', 404);
    }

    const initialCurrent = data.type === 'DURATION' ? 0 : data.currentValue;
    let status: GoalStatus = data.status;
    let completionSource: GoalCompletionSource | null = null;

    if (status === 'COMPLETED') {
      completionSource = 'MANUAL';
    } else if (status === 'ACTIVE' && initialCurrent >= data.targetValue) {
      status = 'COMPLETED';
      completionSource = 'AUTO';
    }

    const goal = await prisma.goal.create({
      data: {
        userId,
        title: data.title,
        description: data.description,
        type: data.type,
        targetValue: data.targetValue,
        currentValue: initialCurrent,
        baselineValue: 0,
        completionSource,
        deadline: data.deadline,
        status,
        roadmapId: data.roadmapId || null,
      },
    });

    res.status(201).json({ success: true, data: goal });
  } catch (error) {
    next(error);
  }
};

export const updateGoal = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const data = goalUpdateSchema.parse(req.body);

    const updated = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          type: GoalType;
          targetValue: number;
          currentValue: number;
          status: GoalStatus;
          completionSource: GoalCompletionSource | null;
          deadline: Date | null;
        }>
      >(Prisma.sql`
        SELECT "id", "userId", "type", "targetValue", "currentValue", "status", "completionSource", "deadline"
        FROM "Goal"
        WHERE "id" = ${id} AND "userId" = ${userId}
        FOR UPDATE
      `);

      const existing = locked[0];
      if (!existing) throw new AppError('Goal not found', 404);

      if (data.type !== undefined && data.type !== existing.type) {
        throw new AppError('Goal type cannot be changed after creation', 400);
      }

      const effectiveType = existing.type;
      if (
        effectiveType === 'DURATION' &&
        (data.currentValue !== undefined || data.incrementBy !== undefined)
      ) {
        throw new AppError(
          'Manual numeric progress adjustments are disabled for DURATION goals; log a learning session instead',
          400
        );
      }

      const nextTarget = data.targetValue ?? existing.targetValue;
      let nextCurrent = existing.currentValue;
      if (data.incrementBy !== undefined) {
        nextCurrent = Math.max(0, existing.currentValue + data.incrementBy);
      } else if (data.currentValue !== undefined) {
        nextCurrent = Math.max(0, data.currentValue);
      }

      let nextStatus: GoalStatus = data.status ?? existing.status;
      let nextCompletionSource: GoalCompletionSource | null = existing.completionSource;

      if (data.status === 'COMPLETED') {
        nextCompletionSource = 'MANUAL';
      } else if (data.status === 'ACTIVE' || data.status === 'FAILED') {
        nextCompletionSource = null;
      } else if (
        nextStatus !== 'FAILED' &&
        (data.currentValue !== undefined ||
          data.incrementBy !== undefined ||
          data.targetValue !== undefined)
      ) {
        if (
          nextStatus === 'COMPLETED' &&
          (nextCompletionSource === 'MANUAL' || nextCompletionSource === 'LEGACY')
        ) {
          // Preserve manual/legacy completed status
        } else if (nextCurrent >= nextTarget) {
          nextStatus = 'COMPLETED';
          nextCompletionSource = 'AUTO';
        } else {
          nextStatus = 'ACTIVE';
          nextCompletionSource = null;
        }
      }

      const { incrementBy: _inc, ...restData } = data;
      return tx.goal.update({
        where: { id },
        data: {
          ...restData,
          currentValue: nextCurrent,
          targetValue: nextTarget,
          status: nextStatus,
          completionSource: nextCompletionSource,
          deadline: data.deadline !== undefined ? data.deadline : existing.deadline,
        },
      });
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteGoal = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);

    const existing = await prisma.goal.findFirst({ where: { id, userId } });
    if (!existing) throw new AppError('Goal not found', 404);

    await prisma.goal.delete({ where: { id } });

    res.json({ success: true, message: 'Goal deleted successfully' });
  } catch (error) {
    next(error);
  }
};
