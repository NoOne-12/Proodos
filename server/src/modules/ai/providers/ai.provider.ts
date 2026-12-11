import { AppError } from '../../../utils/errors';
import { SupportedAIProvider } from '../ai.types';

export class AIProviderError extends AppError {
  public readonly provider: SupportedAIProvider;

  constructor(message: string, statusCode: number, provider: SupportedAIProvider) {
    super(message, statusCode);
    this.provider = provider;
  }
}

/**
 * Extracts and parses JSON from an LLM text response, tolerating optional markdown code fences.
 */
export function parseJsonResponse(rawText: string, provider: SupportedAIProvider): unknown {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(withoutFences);
  } catch {
    throw new AIProviderError(
      `AI provider (${provider}) returned malformed JSON output.`,
      502,
      provider
    );
  }
}
