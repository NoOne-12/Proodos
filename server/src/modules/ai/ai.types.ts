export interface AIRoadmapGenerationInput {
  goal: string;
  currentKnowledge?: string;
  desiredDuration?: string;
  availableStudyTime?: string;
  learningPreferences?: string;
  expectedOutcome?: string;
}

export interface AISkillDraft {
  title: string;
  description?: string;
  order: number;
  estimatedMinutes?: number;
}

export interface AICategoryDraft {
  name: string;
  description?: string;
  order: number;
  skills: AISkillDraft[];
}

export interface AIRoadmapDraft {
  title: string;
  description: string;
  dailyTargetMinutes: number;
  estimatedDurationWeeks?: number;
  suggestedMilestones: string[];
  expectedOutcomes: string[];
  categories: AICategoryDraft[];
}

export interface AIRoadmapImproveInput {
  draft: AIRoadmapDraft;
  instructions: string;
}

export type SupportedAIProvider = 'openai' | 'gemini';

export interface AIProviderConfig {
  provider: SupportedAIProvider;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
}

export interface ChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface AIChatCompletionInput {
  systemPrompt: string;
  messages: ChatMessageInput[];
}

export interface AIProvider {
  readonly name: SupportedAIProvider;
  generateRoadmap(input: AIRoadmapGenerationInput): Promise<unknown>;
  improveRoadmap(input: AIRoadmapImproveInput): Promise<unknown>;
  generateChatResponse(input: AIChatCompletionInput): Promise<string>;
}
