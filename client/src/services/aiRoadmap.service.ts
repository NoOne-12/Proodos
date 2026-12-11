import api from './api';
import {
  AIRoadmapDraft,
  AIRoadmapGenerationInput,
  AIRoadmapImproveInput,
  Roadmap,
} from '../types';

export async function generateAIRoadmapDraft(
  input: AIRoadmapGenerationInput
): Promise<AIRoadmapDraft> {
  const res = await api.post<{ success: boolean; data: AIRoadmapDraft }>(
    '/ai/roadmaps/generate',
    input
  );
  return res.data.data;
}

export async function improveAIRoadmapDraft(
  input: AIRoadmapImproveInput
): Promise<AIRoadmapDraft> {
  const res = await api.post<{ success: boolean; data: AIRoadmapDraft }>(
    '/ai/roadmaps/improve',
    input
  );
  return res.data.data;
}

function buildPersistedDescription(draft: AIRoadmapDraft): string {
  const sections: string[] = [draft.description.trim()];

  if (draft.suggestedMilestones.length > 0) {
    sections.push(
      `Suggested Milestones:\n${draft.suggestedMilestones.map((m) => `- ${m}`).join('\n')}`
    );
  }

  if (draft.expectedOutcomes.length > 0) {
    sections.push(
      `Expected Outcomes:\n${draft.expectedOutcomes.map((o) => `- ${o}`).join('\n')}`
    );
  }

  return sections.filter(Boolean).join('\n\n');
}

export async function approveAndCreateRoadmap(
  draft: AIRoadmapDraft,
  targetDate?: string
): Promise<Roadmap> {
  const computedTargetDate = targetDate
    ? new Date(targetDate).toISOString()
    : draft.estimatedDurationWeeks
      ? new Date(Date.now() + draft.estimatedDurationWeeks * 7 * 24 * 60 * 60 * 1000).toISOString()
      : undefined;

  const payload = {
    title: draft.title.trim(),
    description: buildPersistedDescription(draft),
    dailyTargetMinutes: Number(draft.dailyTargetMinutes) || 30,
    targetDate: computedTargetDate,
    categories: draft.categories.map((cat, catIdx) => ({
      name: cat.name.trim(),
      description: cat.description?.trim() || undefined,
      order: catIdx + 1,
      skills: cat.skills.map((skill, skillIdx) => ({
        title: skill.title.trim(),
        description: skill.description?.trim() || undefined,
        order: skillIdx + 1,
        estimatedMinutes: skill.estimatedMinutes ? Number(skill.estimatedMinutes) : undefined,
      })),
    })),
  };

  const res = await api.post<{ success: boolean; data: Roadmap }>('/roadmaps', payload);
  return res.data.data;
}
