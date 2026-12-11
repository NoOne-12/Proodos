import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { z } from 'zod';
import { AppError } from '../utils/errors';

const nestedSkillSchema = z.object({
  title: z.string().trim().min(1, 'Skill title is required').max(160),
  description: z.string().trim().max(600).optional(),
  notes: z.string().trim().max(1000).optional(),
  order: z.number().int().min(0),
  estimatedMinutes: z.number().int().min(1).max(6000).optional().nullable(),
});

const nestedCategorySchema = z
  .object({
    name: z.string().trim().min(1, 'Category name is required').max(120),
    description: z.string().trim().max(500).optional(),
    order: z.number().int().min(0),
    skills: z
      .array(nestedSkillSchema)
      .min(1, 'Each category must contain at least one skill')
      .max(40),
  })
  .superRefine((category, ctx) => {
    const seen = new Set<string>();
    category.skills.forEach((skill, idx) => {
      const normalized = skill.title.toLowerCase();
      if (seen.has(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate skill "${skill.title}" in category "${category.name}"`,
          path: ['skills', idx, 'title'],
        });
      }
      seen.add(normalized);
    });
  });

const baseRoadmapSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(160),
  description: z.string().trim().max(4000).optional(),
  targetDate: z.string().optional().transform(str => str ? new Date(str) : undefined),
  dailyTargetMinutes: z.number().int().min(1).max(720).default(30),
  categories: z.array(nestedCategorySchema).max(20).optional(),
});

const roadmapUpdateSchema = baseRoadmapSchema.omit({ categories: true }).partial();

const roadmapSchema = baseRoadmapSchema.superRefine((roadmap, ctx) => {
  if (!roadmap.categories) return;
  const seen = new Set<string>();
  roadmap.categories.forEach((cat, idx) => {
    const normalized = cat.name.toLowerCase();
    if (seen.has(normalized)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate category "${cat.name}"`,
        path: ['categories', idx, 'name'],
      });
    }
    seen.add(normalized);
  });
});

export const getRoadmaps = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const roadmaps = await prisma.roadmap.findMany({
      where: { userId },
      include: {
        categories: {
          include: {
            skills: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: roadmaps });
  } catch (error) {
    next(error);
  }
};

export const getRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    
    const roadmap = await prisma.roadmap.findFirst({
      where: { id, userId },
      include: {
        categories: {
          orderBy: { order: 'asc' },
          include: {
            skills: {
              orderBy: { order: 'asc' }
            }
          }
        }
      }
    });

    if (!roadmap) {
      throw new AppError('Roadmap not found', 404);
    }

    res.json({ success: true, data: roadmap });
  } catch (error) {
    next(error);
  }
};

export const createRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const { categories, ...roadmapData } = roadmapSchema.parse(req.body);

    const roadmap = await prisma.$transaction(
      async (tx) => {
        return tx.roadmap.create({
          data: {
            ...roadmapData,
            userId,
            ...(categories && categories.length > 0
              ? {
                  categories: {
                    create: categories.map((category, catIdx) => ({
                      name: category.name,
                      description: category.description,
                      order: category.order ?? catIdx + 1,
                      skills: {
                        create: category.skills.map((skill, skillIdx) => ({
                          title: skill.title,
                          description: skill.description,
                          notes: skill.notes,
                          order: skill.order ?? skillIdx + 1,
                          estimatedMinutes: skill.estimatedMinutes ?? null,
                        })),
                      },
                    })),
                  },
                }
              : {}),
          },
          include: {
            categories: {
              orderBy: { order: 'asc' },
              include: {
                skills: {
                  orderBy: { order: 'asc' },
                },
              },
            },
          },
        });
      },
      { maxWait: 10_000, timeout: 20_000 }
    );

    res.status(201).json({ success: true, data: roadmap });
  } catch (error) {
    next(error);
  }
};

export const updateRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const data = roadmapUpdateSchema.parse(req.body);
    
    const existing = await prisma.roadmap.findFirst({ where: { id, userId } });
    if (!existing) throw new AppError('Roadmap not found', 404);
    
    const roadmap = await prisma.roadmap.update({
      where: { id },
      data
    });
    
    res.json({ success: true, data: roadmap });
  } catch (error) {
    next(error);
  }
};

export const deleteRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    
    const existing = await prisma.roadmap.findFirst({ where: { id, userId } });
    if (!existing) throw new AppError('Roadmap not found', 404);
    
    await prisma.roadmap.delete({ where: { id } });
    
    res.json({ success: true, message: 'Roadmap deleted successfully' });
  } catch (error) {
    next(error);
  }
};
