import { ZodError } from 'zod';
import { AppError } from '../../../utils/errors';
import {
  AIProvider,
  AIRoadmapDraft,
  AIRoadmapGenerationInput,
  AIRoadmapImproveInput,
} from '../ai.types';
import { aiRoadmapDraftSchema } from '../ai.validator';

export class RoadmapGeneratorService {
  constructor(private readonly provider: AIProvider) {}

  async generate(input: AIRoadmapGenerationInput): Promise<AIRoadmapDraft> {
    const rawDraft = await this.provider.generateRoadmap(input);
    return this.validateAndNormalize(rawDraft);
  }

  async improve(input: AIRoadmapImproveInput): Promise<AIRoadmapDraft> {
    const rawDraft = await this.provider.improveRoadmap(input);
    return this.validateAndNormalize(rawDraft);
  }

  private validateAndNormalize(rawDraft: unknown): AIRoadmapDraft {
    const parsed = aiRoadmapDraftSchema.safeParse(rawDraft);
    if (!parsed.success) {
      throw new AIValidationError(parsed.error);
    }

    const draft = parsed.data;

    // Sort and normalize 1-based sequential ordering for categories and skills
    const normalizedCategories = [...draft.categories]
      .sort((a, b) => a.order - b.order)
      .map((category, catIdx) => ({
        name: category.name,
        description: category.description,
        order: catIdx + 1,
        skills: [...category.skills]
          .sort((a, b) => a.order - b.order)
          .map((skill, skillIdx) => ({
            title: skill.title,
            description: skill.description,
            order: skillIdx + 1,
            estimatedMinutes: skill.estimatedMinutes,
          })),
      }));

    return {
      title: draft.title,
      description: draft.description,
      dailyTargetMinutes: draft.dailyTargetMinutes,
      estimatedDurationWeeks: draft.estimatedDurationWeeks,
      suggestedMilestones: draft.suggestedMilestones,
      expectedOutcomes: draft.expectedOutcomes,
      categories: normalizedCategories,
    };
  }
}

export class AIValidationError extends AppError {
  public readonly issues: ZodError['errors'];

  constructor(zodError: ZodError) {
    const firstIssue = zodError.errors[0]?.message || 'Malformed AI roadmap output';
    super(`AI generated an invalid roadmap structure: ${firstIssue}`, 422);
    this.issues = zodError.errors;
  }
}
