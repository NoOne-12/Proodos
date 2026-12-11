import { AppError } from '../../../utils/errors';
import { AIProvider, SupportedAIProvider } from '../ai.types';
import { GeminiProvider } from './gemini.provider';
import { OpenAIProvider } from './openai.provider';

export function createAIProvider(): AIProvider {
  const rawProvider = (process.env.AI_PROVIDER || 'openai').trim().toLowerCase();
  const apiKey = (process.env.AI_API_KEY || '').trim();
  const model = process.env.AI_MODEL?.trim() || undefined;

  if (!apiKey) {
    throw new AppError(
      'AI roadmap generation is not configured on the server (missing AI_API_KEY).',
      503
    );
  }

  const providerName = rawProvider as SupportedAIProvider;

  switch (providerName) {
    case 'openai':
      return new OpenAIProvider({ provider: 'openai', apiKey, model });
    case 'gemini':
      return new GeminiProvider({ provider: 'gemini', apiKey, model });
    default:
      throw new AppError(
        `Unsupported AI_PROVIDER "${rawProvider}". Supported providers: openai, gemini.`,
        500
      );
  }
}
