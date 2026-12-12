import {
  AIChatCompletionInput,
  AIProvider,
  AIProviderConfig,
  AIRoadmapGenerationInput,
  AIRoadmapImproveInput,
} from '../ai.types';
import { buildGenerateRoadmapPrompt, buildImproveRoadmapPrompt } from '../prompts/roadmap.prompt';
import { AIProviderError, parseJsonResponse } from './ai.provider';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_RESPONSE_BYTES = 512_000;

export class GeminiProvider implements AIProvider {
  public readonly name = 'gemini' as const;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: AIProviderConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model || DEFAULT_GEMINI_MODEL;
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
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 2048,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new AIProviderError(
          `Gemini API request failed (${response.status})${errorBody ? `: ${errorBody.slice(0, 200)}` : ''}`,
          502,
          this.name
        );
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const content = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!content) {
        throw new AIProviderError('Gemini returned an empty response.', 502, this.name);
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new AIProviderError('Gemini response exceeded maximum allowed size.', 502, this.name);
      }

      return content;
    } catch (error) {
      if (error instanceof AIProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AIProviderError('Gemini request timed out. Please try again.', 504, this.name);
      }
      throw new AIProviderError(
        `Failed to communicate with Gemini: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Pass API key in header rather than URL query string to avoid leaking in logs
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 4096,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new AIProviderError(
          `Gemini API request failed (${response.status})${errorBody ? `: ${errorBody.slice(0, 200)}` : ''}`,
          502,
          this.name
        );
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const content = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!content) {
        throw new AIProviderError('Gemini returned an empty response.', 502, this.name);
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new AIProviderError('Gemini response exceeded maximum allowed size.', 502, this.name);
      }

      return parseJsonResponse(content, this.name);
    } catch (error) {
      if (error instanceof AIProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AIProviderError('Gemini request timed out. Please try again.', 504, this.name);
      }
      throw new AIProviderError(
        `Failed to communicate with Gemini: ${error instanceof Error ? error.message : 'Unknown error'}`,
        502,
        this.name
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
