export interface AssistantPromptOptions {
  learningContextText?: string;
  conversationSummary?: string;
}

const CONTEXT_SECTION_PREFIX = '\n\nUser learning context:\n';

/**
 * Builds the core advisory instructions and optional conversation summary.
 * This portion is always preserved intact before any learning context is attached.
 */
export function buildBaseAssistantInstructions(conversationSummary?: string): string {
  const sections: string[] = [
    [
      'You are the Proodos AI Learning Assistant — a practical study mentor helping the user understand topics, continue roadmaps, plan sessions, and stay consistent.',
      'Guidelines:',
      '- Grounding: Use retrieved context when relevant; never invent records; separate verified data from advice.',
      '- Scope: Answer directly without repeating all context. Skip personal stats for general questions. Prioritize Selected Roadmap; never mix unrelated roadmaps.',
      '- Next steps & skill help: Prioritize unfinished IN_PROGRESS skills (explain choices if multiple), then NOT_STARTED by order; skip COMPLETED unless asked to review. Distinguish recorded order from inferred prerequisites. Offer task breakdowns, exercises, and proportionate obstacle help without diagnosing.',
      '- Pace & realism: Distinguish recorded study minutes (not skill-completion velocity) from workload estimates and advice. Note missing estimates/history; never guarantee dates.',
      '- Resources & strictly read-only: Only output exact URLs from User-recorded resource URL (never claim verified; never invent URLs—suggest search terms instead). Never claim to modify data.',
      '- Multi-intent & missing data: Address all question parts; compare dates to Reference Date; distinguish empty data, unavailable sources ([Context Availability Note]), and partial subsets.',
    ].join('\n'),
  ];

  if (conversationSummary?.trim()) {
    sections.push(`Earlier conversation summary:\n${conversationSummary.trim()}`);
  }

  return sections.join('\n\n');
}

/**
 * Calculates the remaining character budget available for retrieved learning context
 * after preserving the full base assistant instructions.
 */
export function calculateAvailableContextBudget(
  maxSystemChars: number,
  conversationSummary?: string
): number {
  const baseLength = buildBaseAssistantInstructions(conversationSummary).length;
  return Math.max(0, maxSystemChars - baseLength - CONTEXT_SECTION_PREFIX.length);
}

/**
 * Builds the system prompt for the Proodos AI Learning Assistant.
 */
export function buildAssistantSystemPrompt(options: AssistantPromptOptions = {}): string {
  const basePrompt = buildBaseAssistantInstructions(options.conversationSummary);

  if (options.learningContextText?.trim()) {
    return `${basePrompt}${CONTEXT_SECTION_PREFIX}${options.learningContextText.trim()}`;
  }

  return basePrompt;
}
