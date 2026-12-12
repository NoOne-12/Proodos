import { ChatMessageInput } from '../ai.types';

export interface ContextWindowConfig {
  maxHistoryMessages: number;
  maxHistoryChars: number;
  maxSystemChars: number;
  maxTotalChars: number;
}

export interface ContextWindowInput {
  systemPrompt: string;
  history: ChatMessageInput[];
  latestUserMessage: ChatMessageInput;
  conversationSummary?: string;
}

export interface ContextWindowOutput {
  systemPrompt: string;
  messages: ChatMessageInput[];
  droppedMessageCount: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getContextWindowConfigFromEnv(): ContextWindowConfig {
  return {
    maxHistoryMessages: parsePositiveInt(process.env.AI_CHAT_MAX_HISTORY_MESSAGES, 20),
    maxHistoryChars: parsePositiveInt(process.env.AI_CHAT_MAX_HISTORY_CHARS, 16_000),
    maxSystemChars: parsePositiveInt(process.env.AI_CHAT_MAX_SYSTEM_CHARS, 4_000),
    maxTotalChars: parsePositiveInt(process.env.AI_CHAT_MAX_TOTAL_CHARS, 24_000),
  };
}

/**
 * Selects a bounded, chronological conversation window while always preserving
 * the system prompt and the latest user message.
 */
export class ContextWindowManager {
  private readonly config: ContextWindowConfig;

  constructor(config?: Partial<ContextWindowConfig>) {
    const defaults = getContextWindowConfigFromEnv();
    this.config = {
      maxHistoryMessages: config?.maxHistoryMessages ?? defaults.maxHistoryMessages,
      maxHistoryChars: config?.maxHistoryChars ?? defaults.maxHistoryChars,
      maxSystemChars: config?.maxSystemChars ?? defaults.maxSystemChars,
      maxTotalChars: config?.maxTotalChars ?? defaults.maxTotalChars,
    };
  }

  buildWindow(input: ContextWindowInput): ContextWindowOutput {
    const systemPrompt =
      input.systemPrompt.length > this.config.maxSystemChars
        ? `${input.systemPrompt.slice(0, this.config.maxSystemChars - 3)}...`
        : input.systemPrompt;

    const latestContentBudget = Math.max(
      1,
      this.config.maxTotalChars - systemPrompt.length
    );
    const latestUserMessage: ChatMessageInput =
      input.latestUserMessage.content.length > latestContentBudget
        ? {
            role: 'user',
            content: input.latestUserMessage.content.slice(0, latestContentBudget),
          }
        : input.latestUserMessage;

    const remainingTotalBudget = Math.max(
      0,
      this.config.maxTotalChars - systemPrompt.length - latestUserMessage.content.length
    );
    const effectiveHistoryCharBudget = Math.min(
      this.config.maxHistoryChars,
      remainingTotalBudget
    );

    const selectedReversed: ChatMessageInput[] = [];
    let accumulatedChars = 0;

    for (let i = input.history.length - 1; i >= 0; i--) {
      if (selectedReversed.length >= this.config.maxHistoryMessages) {
        break;
      }

      const msg = input.history[i];
      if (!msg.content) continue;

      if (accumulatedChars + msg.content.length > effectiveHistoryCharBudget) {
        break;
      }

      selectedReversed.push(msg);
      accumulatedChars += msg.content.length;
    }

    const selectedHistory = selectedReversed.reverse();
    const droppedMessageCount = input.history.length - selectedHistory.length;

    return {
      systemPrompt,
      messages: [...selectedHistory, latestUserMessage],
      droppedMessageCount,
    };
  }
}
