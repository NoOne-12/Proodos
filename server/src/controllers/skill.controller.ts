import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { z } from 'zod';
import { AppError } from '../utils/errors';
import { Prisma, SkillStatus } from '@prisma/client';
import { reconcileCountGoalsForSkillTransition } from '../services/goal.service';

const skillSchema = z.object({
  categoryId: z.string().uuid(),
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  order: z.number().int().default(0),
  estimatedMinutes: z.number().int().optional().nullable(),
  resourceUrl: z.string().url('Invalid URL format').optional().nullable().or(z.literal(''))
});

const skillStatusSchema = z.object({
  status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'])
});

export const createSkill = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const data = skillSchema.parse(req.body);
    
    const category = await prisma.category.findUnique({ 
      where: { id: data.categoryId },
      include: { roadmap: true }
    });
    
    if (!category || (category as any).roadmap.userId !== userId) {
      throw new AppError('Category not found', 404);
    }
    
    const skill = await prisma.skill.create({
      data: {
        categoryId: data.categoryId,
        title: data.title,
        description: data.description,
        notes: data.notes,
        order: data.order,
        estimatedMinutes: data.estimatedMinutes,
        resourceUrl: data.resourceUrl ? data.resourceUrl : null
      }
    });
    
    res.status(201).json({ success: true, data: skill });
  } catch (error) {
    next(error);
  }
};

export const updateSkill = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const data = skillSchema.partial().omit({ categoryId: true }).parse(req.body);
    
    const skill = await prisma.skill.findUnique({ 
      where: { id },
      include: { category: { include: { roadmap: true } } }
    });
    
    if (!skill || (skill as any).category.roadmap.userId !== userId) {
      throw new AppError('Skill not found', 404);
    }
    
    const updateData = { ...data };
    if (data.resourceUrl !== undefined) {
      updateData.resourceUrl = data.resourceUrl ? data.resourceUrl : null;
    }
    if (data.notes !== undefined) {
      updateData.notes = data.notes ? data.notes : null;
    }
    
    const updated = await prisma.skill.update({
      where: { id },
      data: updateData
    });
    
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

export const updateSkillStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const { status } = skillStatusSchema.parse(req.body);

    const updated = await prisma.$transaction(async (tx) => {
      const lockedSkills = await tx.$queryRaw<
        Array<{ id: string; status: SkillStatus; roadmapId: string; ownerId: string }>
      >(Prisma.sql`
        SELECT s."id", s."status", r."id" AS "roadmapId", r."userId" AS "ownerId"
        FROM "Skill" s
        JOIN "Category" c ON s."categoryId" = c."id"
        JOIN "Roadmap" r ON c."roadmapId" = r."id"
        WHERE s."id" = ${id}
        FOR UPDATE OF s
      `);

      const skillRow = lockedSkills[0];
      if (!skillRow || skillRow.ownerId !== userId) {
        throw new AppError('Skill not found', 404);
      }

      const wasCompleted = skillRow.status === 'COMPLETED';
      const isCompleted = status === 'COMPLETED';

      const updatedSkill = await tx.skill.update({
        where: { id },
        data: {
          status: status as SkillStatus,
          completedAt: isCompleted ? new Date() : null,
        },
      });

      if (!wasCompleted && isCompleted) {
        await reconcileCountGoalsForSkillTransition(tx, userId, skillRow.roadmapId, 1);
      } else if (wasCompleted && !isCompleted) {
        await reconcileCountGoalsForSkillTransition(tx, userId, skillRow.roadmapId, -1);
      }

      return updatedSkill;
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteSkill = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    
    const skill = await prisma.skill.findUnique({ 
      where: { id },
      include: { category: { include: { roadmap: true } } }
    });
    
    if (!skill || (skill as any).category.roadmap.userId !== userId) {
      throw new AppError('Skill not found', 404);
    }
    
    await prisma.skill.delete({ where: { id } });
    
    res.json({ success: true, message: 'Skill deleted successfully' });
  } catch (error) {
    next(error);
  }
};
