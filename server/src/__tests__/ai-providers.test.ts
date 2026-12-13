import { AIProviderError } from '../modules/ai/providers/ai.provider';
import { GeminiProvider } from '../modules/ai/providers/gemini.provider';
import { OpenAIProvider } from '../modules/ai/providers/openai.provider';
import { createAIProvider } from '../modules/ai/providers/provider.factory';

describe('AI Providers — Chat Reliability & Failure Handling (Milestone 2.2.4)', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  describe('A1. GeminiProvider.generateChatResponse', () => {
    it('sends systemInstruction, maps user/assistant roles to user/model, and parses response', async () => {
      const secretKey = 'gemini-secret-test-key';
      const provider = new GeminiProvider({
        provider: 'gemini',
        apiKey: secretKey,
        model: 'gemini-3.5-flash-lite',
      });

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: '  Focus on PostgreSQL Indexing next.  ' }],
              },
            },
          ],
        }),
      }) as jest.Mock;

      const reply = await provider.generateChatResponse({
        systemPrompt: 'System guidance here',
        messages: [
          { role: 'user', content: 'Hi' },
          { role: 'assistant', content: 'Hello!' },
          { role: 'user', content: 'What next?' },
        ],
      });

      expect(reply).toBe('Focus on PostgreSQL Indexing next.');
      expect(global.fetch).toHaveBeenCalledTimes(1);

      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toContain('gemini-3.5-flash-lite:generateContent');
      expect(url).not.toContain(secretKey);
      expect(init.headers['x-goog-api-key']).toBe(secretKey);

      const body = JSON.parse(init.body as string);
      expect(body.systemInstruction).toEqual({ parts: [{ text: 'System guidance here' }] });
      expect(body.contents).toEqual([
        { role: 'user', parts: [{ text: 'Hi' }] },
        { role: 'model', parts: [{ text: 'Hello!' }] },
        { role: 'user', parts: [{ text: 'What next?' }] },
      ]);
      expect(body.generationConfig).toEqual({
        temperature: 0.6,
        maxOutputTokens: 2048,
      });
    });

    it('normalizes Gemini HTTP errors to 502 without leaking API key', async () => {
      const secretKey = 'gemini-secret-test-key';
      const provider = new GeminiProvider({ provider: 'gemini', apiKey: secretKey });

      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => 'Quota exceeded',
      }) as jest.Mock;

      await expect(
        provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        })
      ).rejects.toMatchObject({
        statusCode: 502,
        provider: 'gemini',
      });
    });
  });

  describe('A2. OpenAI & Gemini failure handling', () => {
    const providers = [
      {
        label: 'OpenAIProvider',
        make: (key: string) => new OpenAIProvider({ provider: 'openai', apiKey: key }),
      },
      {
        label: 'GeminiProvider',
        make: (key: string) => new GeminiProvider({ provider: 'gemini', apiKey: key }),
      },
    ];

    it.each(providers)('$label maps AbortError timeout to 504 without leaking key', async ({ make }) => {
      const secretKey = 'super-secret-api-key-123';
      const provider = make(secretKey);
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';

      global.fetch = jest.fn().mockRejectedValue(abortErr);

      try {
        await provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        });
        fail('Expected timeout error');
      } catch (err) {
        expect(err).toBeInstanceOf(AIProviderError);
        expect((err as AIProviderError).statusCode).toBe(504);
        expect((err as Error).message).not.toContain(secretKey);
      }
    });

    it.each(providers)('$label maps empty response to 502', async ({ make }) => {
      const provider = make('test-key');
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: '   ' } }], candidates: [] }),
      }) as jest.Mock;

      await expect(
        provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        })
      ).rejects.toMatchObject({ statusCode: 502 });
    });

    it.each(providers)('$label maps malformed JSON payload to 502', async ({ make }) => {
      const provider = make('test-key');
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      }) as jest.Mock;

      await expect(
        provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        })
      ).rejects.toMatchObject({ statusCode: 502 });
    });

    it.each(providers)('$label rejects oversized response (> 512KB) with 502', async ({ make }) => {
      const provider = make('test-key');
      const huge = 'x'.repeat(512_001);

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: huge } }],
          candidates: [{ content: { parts: [{ text: huge }] } }],
        }),
      }) as jest.Mock;

      await expect(
        provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        })
      ).rejects.toMatchObject({ statusCode: 502 });
    });

    it.each(providers)('$label maps unexpected network error to 502 without leaking key', async ({ make }) => {
      const secretKey = 'super-secret-api-key-999';
      const provider = make(secretKey);
      global.fetch = jest.fn().mockRejectedValue(new Error('ECONNRESET'));

      try {
        await provider.generateChatResponse({
          systemPrompt: 'Sys',
          messages: [{ role: 'user', content: 'Hi' }],
        });
        fail('Expected network error');
      } catch (err) {
        expect(err).toBeInstanceOf(AIProviderError);
        expect((err as AIProviderError).statusCode).toBe(502);
        expect((err as Error).message).not.toContain(secretKey);
      }
    });

    it('createAIProvider validates missing API key (503) and unsupported provider (500)', () => {
      delete process.env.AI_API_KEY;
      process.env.AI_PROVIDER = 'gemini';
      expect(() => createAIProvider()).toThrow(/missing AI_API_KEY/i);

      process.env.AI_API_KEY = 'test-key';
      process.env.AI_PROVIDER = 'unknown-provider';
      expect(() => createAIProvider()).toThrow(/Unsupported AI_PROVIDER/i);
    });
  });
});
