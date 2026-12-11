import { AIRoadmapGenerationInput, AIRoadmapImproveInput } from '../ai.types';

const ROADMAP_JSON_SCHEMA_DESCRIPTION = `{
  "title": "string (concise, descriptive roadmap title, max 160 chars)",
  "description": "string (clear overview of the roadmap and approach, max 2000 chars)",
  "dailyTargetMinutes": "integer (recommended daily study minutes between 15 and 480)",
  "estimatedDurationWeeks": "integer (optional realistic total weeks between 1 and 260)",
  "suggestedMilestones": ["string (3 to 6 concrete milestone checkpoints)"],
  "expectedOutcomes": ["string (3 to 6 measurable outcomes upon completion)"],
  "categories": [
    {
      "name": "string (unique category name, max 120 chars)",
      "description": "string (optional brief summary of this stage)",
      "order": "integer (1-based sequential order: 1, 2, 3...)",
      "skills": [
        {
          "title": "string (unique skill/topic name within category, max 160 chars)",
          "description": "string (optional actionable scope of what to practice/learn)",
          "order": "integer (1-based sequential order within category: 1, 2, 3...)",
          "estimatedMinutes": "integer (realistic minutes to learn/practice, between 15 and 6000)"
        }
      ]
    }
  ]
}`;

export function buildGenerateRoadmapPrompt(input: AIRoadmapGenerationInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    'You are an expert curriculum designer and technical learning coach for Proodos, a personal learning roadmap application.',
    'Generate a practical, well-structured, logically ordered learning roadmap tailored to the user goal and constraints.',
    'Rules:',
    '- Return ONLY a valid JSON object matching the required schema. Do not include markdown fences or commentary.',
    '- Order categories and skills from foundational prerequisites to advanced mastery (1-based sequential order).',
    '- Do not include duplicate category names or duplicate skill titles within the same category.',
    '- Keep skill titles concise and actionable; use estimatedMinutes to reflect realistic study + practice time.',
    '- Do not include any userId, database IDs, or personal user metadata.',
    `Required JSON structure:\n${ROADMAP_JSON_SCHEMA_DESCRIPTION}`,
  ].join('\n');

  const lines: string[] = [`Learning Goal: ${input.goal}`];
  if (input.currentKnowledge) lines.push(`Current Knowledge: ${input.currentKnowledge}`);
  if (input.desiredDuration) lines.push(`Desired Duration: ${input.desiredDuration}`);
  if (input.availableStudyTime) lines.push(`Available Study Time: ${input.availableStudyTime}`);
  if (input.learningPreferences) lines.push(`Learning Preferences: ${input.learningPreferences}`);
  if (input.expectedOutcome) lines.push(`Expected Outcome: ${input.expectedOutcome}`);

  return {
    systemPrompt,
    userPrompt: lines.join('\n'),
  };
}

export function buildImproveRoadmapPrompt(input: AIRoadmapImproveInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    'You are an expert curriculum designer and technical learning coach for Proodos.',
    'You will receive an existing roadmap draft (JSON) and improvement instructions from the user.',
    'Rules:',
    '- Return ONLY a valid JSON object matching the required schema. Do not include markdown fences or commentary.',
    '- Preserve existing categories, skills, descriptions, and estimates unless the user explicitly asks to change, add, remove, or reorder them.',
    '- Maintain 1-based sequential ordering for categories and skills.',
    '- Do not include duplicate category names or duplicate skill titles within the same category.',
    '- Do not include any userId, database IDs, or personal user metadata.',
    `Required JSON structure:\n${ROADMAP_JSON_SCHEMA_DESCRIPTION}`,
  ].join('\n');

  const userPrompt = [
    'Current Roadmap Draft (JSON):',
    JSON.stringify(input.draft, null, 2),
    '',
    `Requested Improvements:\n${input.instructions}`,
  ].join('\n');

  return {
    systemPrompt,
    userPrompt,
  };
}
