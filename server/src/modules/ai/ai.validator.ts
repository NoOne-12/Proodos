import { z } from 'zod';

const MAX_TOTAL_SKILLS = 150;

export const aiSkillDraftSchema = z.object({
  title: z.string().trim().min(1, 'Skill title is required').max(160, 'Skill title is too long'),
  description: z.string().trim().max(600, 'Skill description is too long').optional(),
  order: z.coerce.number().int().min(1).max(200),
  estimatedMinutes: z.coerce.number().int().min(5, 'Estimated minutes must be at least 5').max(6000, 'Estimated minutes is too large').optional(),
});

export const aiCategoryDraftSchema = z
  .object({
    name: z.string().trim().min(1, 'Category name is required').max(120, 'Category name is too long'),
    description: z.string().trim().max(500, 'Category description is too long').optional(),
    order: z.coerce.number().int().min(1).max(100),
    skills: z
      .array(aiSkillDraftSchema)
      .min(1, 'Each category must contain at least one skill')
      .max(40, 'A category cannot contain more than 40 skills'),
  })
  .superRefine((category, ctx) => {
    const seenSkills = new Set<string>();
    category.skills.forEach((skill, idx) => {
      const normalized = skill.title.toLowerCase();
      if (seenSkills.has(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate skill "${skill.title}" in category "${category.name}"`,
          path: ['skills', idx, 'title'],
        });
      }
      seenSkills.add(normalized);
    });
  });

export const aiRoadmapDraftSchema = z
  .object({
    title: z.string().trim().min(1, 'Roadmap title is required').max(160, 'Roadmap title is too long'),
    description: z.string().trim().min(1, 'Roadmap description is required').max(2000, 'Roadmap description is too long'),
    dailyTargetMinutes: z.coerce.number().int().min(5).max(720).default(60),
    estimatedDurationWeeks: z.coerce.number().int().min(1).max(260).optional(),
    suggestedMilestones: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
    expectedOutcomes: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
    categories: z
      .array(aiCategoryDraftSchema)
      .min(1, 'Roadmap must contain at least one category')
      .max(20, 'Roadmap cannot contain more than 20 categories'),
  })
  .superRefine((draft, ctx) => {
    const seenCategories = new Set<string>();
    let totalSkills = 0;

    draft.categories.forEach((cat, idx) => {
      const normalized = cat.name.toLowerCase();
      if (seenCategories.has(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate category "${cat.name}"`,
          path: ['categories', idx, 'name'],
        });
      }
      seenCategories.add(normalized);
      totalSkills += cat.skills.length;
    });

    if (totalSkills > MAX_TOTAL_SKILLS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Total number of skills (${totalSkills}) exceeds maximum allowed (${MAX_TOTAL_SKILLS})`,
        path: ['categories'],
      });
    }
  });

export const generateRoadmapInputSchema = z.object({
  goal: z
    .string()
    .trim()
    .min(10, 'Please describe your learning goal in at least 10 characters')
    .max(2000, 'Learning goal description is too long (max 2000 characters)'),
  currentKnowledge: z.string().trim().max(1000, 'Current knowledge is too long').optional(),
  desiredDuration: z.string().trim().max(100, 'Desired duration is too long').optional(),
  availableStudyTime: z.string().trim().max(100, 'Available study time is too long').optional(),
  learningPreferences: z.string().trim().max(500, 'Learning preferences is too long').optional(),
  expectedOutcome: z.string().trim().max(500, 'Expected outcome is too long').optional(),
});

export const improveRoadmapInputSchema = z.object({
  draft: aiRoadmapDraftSchema,
  instructions: z
    .string()
    .trim()
    .min(3, 'Please provide improvement instructions (at least 3 characters)')
    .max(1500, 'Improvement instructions are too long (max 1500 characters)'),
});

export const conversationIdParamSchema = z.object({
  id: z.string().uuid('Invalid conversation ID'),
});

export const createConversationSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Conversation title cannot be empty')
    .max(120, 'Conversation title is too long (max 120 characters)')
    .optional(),
  roadmapId: z.string().uuid('Invalid roadmap ID').optional().nullable(),
});

export const updateConversationSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Conversation title cannot be empty')
      .max(120, 'Conversation title is too long (max 120 characters)')
      .optional(),
    roadmapId: z.string().uuid('Invalid roadmap ID').optional().nullable(),
  })
  .refine((data) => data.title !== undefined || data.roadmapId !== undefined, {
    message: 'At least one field (title or roadmapId) must be provided',
  });

export const sendMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(4000, 'Message is too long (max 4000 characters)'),
  clientMessageId: z
    .string()
    .trim()
    .min(1, 'clientMessageId cannot be empty')
    .max(120, 'clientMessageId is too long')
    .optional(),
  roadmapId: z.string().uuid('Invalid roadmap ID').optional().nullable(),
});
