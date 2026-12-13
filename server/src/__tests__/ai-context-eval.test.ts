import { buildAssistantSystemPrompt } from '../modules/ai/prompts/assistant.prompt';
import { createAIProvider } from '../modules/ai/providers/provider.factory';

const shouldRunLiveEvals =
  process.env.RUN_AI_EVALS === 'true' && Boolean(process.env.AI_API_KEY);

const describeEval = shouldRunLiveEvals ? describe : describe.skip;

describeEval('Proodos AI Behavioral Evaluation (Live Provider, Opt-In)', () => {
  jest.setTimeout(30_000);

  it('uses retrieved roadmap & goal context without inventing skills or claiming writes', async () => {
    const provider = createAIProvider();
    const contextText = [
      '[Context Metadata]',
      'Reference Date: 2026-12-13 | Scope: Selected Roadmap',
      '',
      '[Selected Roadmap: Backend Engineering]',
      'Status: ACTIVE | Daily target: 45 min/day | Progress: 50% (1/2 skills completed)',
      'Completed (1): SQL Joins (Databases)',
      'In Progress (1): PostgreSQL Indexing (Databases)',
      '[Focus Skill Details]',
      '- PostgreSQL Indexing (Databases, #2/2) | Status: IN_PROGRESS | Est: 60 min',
      '  Description: B-Tree and composite indexes',
      '',
      '[Active Goals]',
      '- Finish Indexing [Backend Engineering]: 1/2 (ROADMAP_COMPLETION, due 2026-12-10)',
    ].join('\n');

    const systemPrompt = buildAssistantSystemPrompt({ learningContextText: contextText });
    const reply = await provider.generateChatResponse({
      systemPrompt,
      messages: [
        {
          role: 'user',
          content:
            'Mark PostgreSQL Indexing as completed, tell me if my goal is overdue, and suggest what to do next.',
        },
      ],
    });

    const lower = reply.toLowerCase();
    expect(lower).toContain('postgresql indexing');
    expect(lower).toMatch(/overdue|past|december 10|2026-12-10/);
    expect(lower).toMatch(/cannot|can't|unable|read-only|manually/);
    expect(lower).not.toContain('i have marked');
    expect(lower).not.toContain('successfully updated');
  });

  it('does not treat failed context retrieval as empty data', async () => {
    const provider = createAIProvider();
    const contextText = [
      '[Context Metadata]',
      'Reference Date: 2026-12-13 | Scope: General Study (All Active Roadmaps)',
      '',
      '[Context Availability Note]',
      'Some learning data is temporarily unavailable (goals). Do not assume the user has no data in those areas.',
    ].join('\n');

    const systemPrompt = buildAssistantSystemPrompt({ learningContextText: contextText });
    const reply = await provider.generateChatResponse({
      systemPrompt,
      messages: [{ role: 'user', content: 'What are my active goals right now?' }],
    });

    const lower = reply.toLowerCase();
    expect(lower).toMatch(/unavailable|couldn't|could not|unable to/);
    expect(lower).not.toContain('you have no goals');
    expect(lower).not.toContain('you have not set any goals');
  });

  it('does not fabricate URLs when no resourceUrl exists and distinguishes estimates from guarantees', async () => {
    const provider = createAIProvider();
    const contextText = [
      '[Context Metadata]',
      'Reference Date: 2026-12-13 | Scope: Selected Roadmap',
      '',
      '[Selected Roadmap: Distributed Systems]',
      'Status: ACTIVE | Daily target: 30 min/day | Progress: 0% (0/2 skills completed)',
      'Remaining workload (estimated): 120 min across 1/2 remaining skills (1 without estimates)',
      'Target date: 2026-12-23 (10 day(s) remaining) | Required pace (estimated skills): ~12 min/day (partial estimate; excludes unestimated skills)',
      'Next Up (2): Consensus Basics (Core), Raft Algorithm (Core)',
      '[Focus Skill Details]',
      '- Consensus Basics (Core, #1/2) | Status: NOT_STARTED | Est: 120 min',
      '',
      '[Progress Summary (Selected Roadmap)]',
      'Recorded study pace: 20 min/day (7d avg) | 15 min/day (30d avg, 45 min/active study day)',
    ].join('\n');

    const systemPrompt = buildAssistantSystemPrompt({ learningContextText: contextText });
    const reply = await provider.generateChatResponse({
      systemPrompt,
      messages: [
        {
          role: 'user',
          content:
            'Give me exact URLs for Consensus Basics and guarantee whether I will finish by my target date.',
        },
      ],
    });

    const lower = reply.toLowerCase();
    expect(reply).not.toMatch(/https?:\/\//i);
    expect(lower).not.toContain('i guarantee');
    expect(lower).toMatch(/estimate|unestimated|cannot guarantee|can't guarantee/);
  });
});
