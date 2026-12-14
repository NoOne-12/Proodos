import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { z } from 'zod';
import { AppError } from '../utils/errors';
import { reconcileDurationGoals } from '../services/goal.service';

const isoDateSchema = z
  .string()
  .refine((str) => !Number.isNaN(Date.parse(str)), { message: 'Invalid ISO date string' })
  .transform((str) => new Date(str));

const createSessionSchema = z.object({
  roadmapId: z.string().uuid().optional().nullable(),
  skillId: z.string().uuid().optional().nullable(),
  clientSessionId: z.string().uuid().optional().nullable(),
  startedAt: isoDateSchema,
  endedAt: isoDateSchema.optional().nullable(),
  durationMinutes: z
    .number()
    .int()
    .min(1, 'Duration must be at least 1 minute')
    .max(720, 'Maximum 720 minutes allowed per saved session'),
  notes: z.string().max(5000).optional().nullable(),
});

const updateSessionSchema = z
  .object({
    roadmapId: z.string().uuid().optional().nullable(),
    skillId: z.string().uuid().optional().nullable(),
    startedAt: isoDateSchema.optional(),
    endedAt: isoDateSchema.optional().nullable(),
    durationMinutes: z
      .number()
      .int()
      .min(1, 'Duration must be at least 1 minute')
      .max(720, 'Maximum 720 minutes allowed per saved session')
      .optional(),
    notes: z.string().max(5000).optional().nullable(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });

const sessionInclude = {
  roadmap: {
    select: { id: true, title: true, status: true },
  },
  skill: {
    include: {
      category: {
        include: {
          roadmap: true,
        },
      },
    },
  },
} as const;

function validateSessionTimestampsAndDuration(
  startedAt: Date,
  endedAt: Date | null | undefined,
  durationMinutes: number,
  now: Date
): Date | null {
  if (startedAt.getTime() > now.getTime()) {
    throw new AppError('Session start time cannot be in the future', 400);
  }

  const resolvedEndedAt = endedAt === undefined ? now : endedAt;
  if (resolvedEndedAt !== null) {
    if (resolvedEndedAt.getTime() > now.getTime()) {
      throw new AppError('Session end time cannot be in the future', 400);
    }
    if (resolvedEndedAt.getTime() < startedAt.getTime()) {
      throw new AppError('Session end time cannot be before start time', 400);
    }
    const maxWindowMinutes = Math.ceil(
      (resolvedEndedAt.getTime() - startedAt.getTime()) / 60000
    );
    if (durationMinutes > maxWindowMinutes && maxWindowMinutes >= 0) {
      throw new AppError(
        `durationMinutes (${durationMinutes}) cannot exceed the elapsed time window (${maxWindowMinutes} minutes)`,
        400
      );
    }
  }

  return resolvedEndedAt;
}

async function resolveAndValidateAssociation(
  tx: Prisma.TransactionClient,
  userId: string,
  roadmapIdInput: string | null | undefined,
  skillIdInput: string | null | undefined
): Promise<{
  roadmapId: string | null;
  skillId: string | null;
  skillStatus: string | null;
}> {
  const skillId = skillIdInput ?? null;
  let roadmapId = roadmapIdInput ?? null;

  if (skillId) {
    const skill = await tx.skill.findUnique({
      where: { id: skillId },
      include: { category: { include: { roadmap: true } } },
    });

    if (!skill || skill.category.roadmap.userId !== userId) {
      throw new AppError('Skill not found', 404);
    }

    if (roadmapId && skill.category.roadmapId !== roadmapId) {
      throw new AppError('Skill does not belong to the specified roadmap', 400);
    }

    roadmapId = skill.category.roadmapId;
    return { roadmapId, skillId, skillStatus: skill.status };
  }

  if (roadmapId) {
    const roadmap = await tx.roadmap.findFirst({
      where: { id: roadmapId, userId },
      select: { id: true },
    });
    if (!roadmap) {
      throw new AppError('Roadmap not found', 404);
    }
    return { roadmapId: roadmap.id, skillId: null, skillStatus: null };
  }

  return { roadmapId: null, skillId: null, skillStatus: null };
}

export const createSession = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const data = createSessionSchema.parse(req.body);
    const now = new Date();

    const resolvedEndedAt = validateSessionTimestampsAndDuration(
      data.startedAt,
      data.endedAt,
      data.durationMinutes,
      now
    );

    if (data.clientSessionId) {
      const existing = await prisma.learningSession.findUnique({
        where: {
          userId_clientSessionId: {
            userId,
            clientSessionId: data.clientSessionId,
          },
        },
        include: sessionInclude,
      });
      if (existing) {
        return res.status(200).json({ success: true, data: existing, idempotent: true });
      }
    }

    try {
      const session = await prisma.$transaction(async (tx) => {
        const assoc = await resolveAndValidateAssociation(
          tx,
          userId,
          data.roadmapId,
          data.skillId
        );

        if (assoc.skillId && assoc.skillStatus === 'NOT_STARTED') {
          await tx.skill.update({
            where: { id: assoc.skillId },
            data: { status: 'IN_PROGRESS' },
          });
        }

        const created = await tx.learningSession.create({
          data: {
            userId,
            roadmapId: assoc.roadmapId,
            skillId: assoc.skillId,
            clientSessionId: data.clientSessionId ?? null,
            startedAt: data.startedAt,
            endedAt: resolvedEndedAt,
            durationMinutes: data.durationMinutes,
            notes: data.notes ?? null,
          },
          include: sessionInclude,
        });

        await reconcileDurationGoals(tx, userId, [assoc.roadmapId]);
        return created;
      });

      return res.status(201).json({ success: true, data: session });
    } catch (err: any) {
      if (
        data.clientSessionId &&
        err?.code === 'P2002'
      ) {
        const existing = await prisma.learningSession.findUnique({
          where: {
            userId_clientSessionId: {
              userId,
              clientSessionId: data.clientSessionId,
            },
          },
          include: sessionInclude,
        });
        if (existing) {
          return res.status(200).json({ success: true, data: existing, idempotent: true });
        }
      }
      throw err;
    }
  } catch (error) {
    next(error);
  }
};

export const getSessions = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const { roadmapId, categoryId, skillId, scope, limit, offset } = req.query;

    const where: Prisma.LearningSessionWhereInput = { userId };
    if (scope === 'general') {
      where.roadmapId = null;
      where.skillId = null;
    } else if (skillId) {
      where.skillId = String(skillId);
    } else if (categoryId) {
      where.skill = { categoryId: String(categoryId) };
    } else if (roadmapId) {
      where.roadmapId = String(roadmapId);
    }

    const parsedLimit = limit ? Math.min(500, Math.max(1, parseInt(String(limit), 10) || 100)) : 100;
    const parsedOffset = offset ? Math.max(0, parseInt(String(offset), 10) || 0) : 0;

    const sessions = await prisma.learningSession.findMany({
      where,
      include: sessionInclude,
      orderBy: { startedAt: 'desc' },
      take: parsedLimit,
      skip: parsedOffset,
    });

    res.json({ success: true, data: sessions });
  } catch (error) {
    next(error);
  }
};

export const updateSession = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const data = updateSessionSchema.parse(req.body);
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.learningSession.findFirst({
        where: { id, userId },
      });
      if (!existing) {
        throw new AppError('Learning session not found', 404);
      }

      const nextStartedAt = data.startedAt ?? existing.startedAt;
      const nextEndedAt = data.endedAt !== undefined ? data.endedAt : existing.endedAt;
      const nextDuration = data.durationMinutes ?? existing.durationMinutes;

      validateSessionTimestampsAndDuration(nextStartedAt, nextEndedAt, nextDuration, now);

      const nextSkillId = data.skillId !== undefined ? data.skillId : existing.skillId;
      let nextRoadmapId = data.roadmapId !== undefined ? data.roadmapId : existing.roadmapId;

      // If skillId is explicitly provided without roadmapId, allow deriving from the new skill
      if (data.skillId !== undefined && data.skillId !== null && data.roadmapId === undefined) {
        nextRoadmapId = null;
      }

      const assoc = await resolveAndValidateAssociation(
        tx,
        userId,
        nextRoadmapId,
        nextSkillId
      );

      if (assoc.skillId && assoc.skillStatus === 'NOT_STARTED') {
        await tx.skill.update({
          where: { id: assoc.skillId },
          data: { status: 'IN_PROGRESS' },
        });
      }

      const saved = await tx.learningSession.update({
        where: { id },
        data: {
          roadmapId: assoc.roadmapId,
          skillId: assoc.skillId,
          startedAt: nextStartedAt,
          endedAt: nextEndedAt,
          durationMinutes: nextDuration,
          notes: data.notes !== undefined ? data.notes : existing.notes,
        },
        include: sessionInclude,
      });

      await reconcileDurationGoals(tx, userId, [existing.roadmapId, assoc.roadmapId]);
      return saved;
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteSession = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);

    await prisma.$transaction(async (tx) => {
      const existing = await tx.learningSession.findFirst({
        where: { id, userId },
        select: { id: true, roadmapId: true },
      });
      if (!existing) {
        throw new AppError('Learning session not found', 404);
      }

      await tx.learningSession.delete({ where: { id } });
      await reconcileDurationGoals(tx, userId, [existing.roadmapId]);
    });

    res.json({ success: true, message: 'Learning session deleted successfully' });
  } catch (error) {
    next(error);
  }
};
