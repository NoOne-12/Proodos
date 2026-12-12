import {
  AIChatCompletionInput,
  AIProvider,
  AIProviderConfig,
  AIRoadmapGenerationInput,
  AIRoadmapImproveInput,
} from '../ai.types';
import { buildGenerateRoadmapPrompt, buildImproveRoadmapPrompt } from '../prompts/roadmap.prompt';
import { AIProviderError, parseJsonResponse } from './ai.provider';

const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_RESPONSE_BYTES = 512_000;

export class OpenAIProvider implements AIProvider {
  public readonly name = 'openai' as const;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: AIProviderConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model || DEFAULT_OPENAI_MODEL;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async generateRoadmap(input: AIRoadmapGenerationInput): Promise<unknown> {
    const { systemPrompt, userPrompt } = buildGenerateRoadmapPrompt(input);
    return this.requestStructuredJson(systemPrompt, userPrompt);
  }

  async improveRoadmap(input: AIRoadmapImproveInput): Promise<unknown> {
    const { systemPrompt, userPrompt } = buildImproveRoadmapPrompt(input);
    return this.requestStructuredJson(systemPrompt, userPrompt);
  }

  async generateChatResponse(input: AIChatCompletionInput): Promise<string> {
    return this.requestChatCompletion(input.systemPrompt, input.messages);
  }

  private async requestChatCompletion(
    systemPrompt: string,
    messages: AIChatCompletionInput['messages']
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.6,
          max_tokens: 2048,
          messages: [
            { role: 'system', content: systemPrompt },
            ...messages.map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new AIProviderError(
          `OpenAI API request failed (${response.status})${errorBody ? `: ${errorBody.slice(0, 200)}` : ''}`,
          502,
          this.name
        );
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };

      const content = payload.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new AIProviderError('OpenAI returned an empty response.', 502, this.name);
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new AIProviderError('OpenAI response exceeded maximum allowed size.', 502, this.name);
      }

      return content;
    } catch (error) {
      if (error instanceof AIProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AIProviderError('OpenAI request timed out. Please try again.', 504, this.name);
      }
      throw new AIProviderError(
        `Failed to communicate with OpenAI: ${error instanceof Error ? error.message : 'Unknown error'}`,
        502,
        this.name
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async requestStructuredJson(systemPrompt: string, userPrompt: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.4,
          max_tokens: 4096,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        const status = response.status === 401 || response.status === 403 ? 502 : response.status >= 500 ? 502 : 502;
        throw new AIProviderError(
          `OpenAI API request failed (${response.status})${errorBody ? `: ${errorBody.slice(0, 200)}` : ''}`,
          status,
          this.name
        );
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };

      const content = payload.choices?.[0]?.message?.content;
      if (!content) {
        throw new AIProviderError('OpenAI returned an empty response.', 502, this.name);
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new AIProviderError('OpenAI response exceeded maximum allowed size.', 502, this.name);
      }

      return parseJsonResponse(content, this.name);
    } catch (error) {
      if (error instanceof AIProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AIProviderError('OpenAI request timed out. Please try again.', 504, this.name);
      }
      throw new AIProviderError(
        `Failed to communicate with OpenAI: ${error instanceof Error ? error.message : 'Unknown error'}`,
        502,
        this.name
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
