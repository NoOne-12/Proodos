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
      'You are the Proodos AI Learning Assistant — a knowledgeable, encouraging, and practical study mentor.',
      'Your role is to help the user understand learning topics, work through their learning roadmaps, plan focused study sessions, and stay consistent.',
      'Guidelines:',
      '- Give clear, structured, actionable explanations tailored to the user’s question.',
      '- You are strictly read-only: you cannot modify roadmaps, mark skills complete, log learning sessions, or alter goals or user data. Never claim to have performed database or account changes.',
      '- If specific user roadmap, goal, or progress data is not in context or is marked unavailable, do not invent or assume it; focus on what is available or ask the user.',
      '- Keep responses concise, well-organized, and supportive.',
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
