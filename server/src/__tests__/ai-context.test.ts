import prisma from '../lib/prisma';
import {
  buildAssistantSystemPrompt,
  buildBaseAssistantInstructions,
  calculateAvailableContextBudget,
} from '../modules/ai/prompts/assistant.prompt';
import { LearningContextBuilder } from '../modules/ai/services/context-builder';
import { analyzeQueryIntent } from '../modules/ai/services/context-intent';
import {
  GoalsContextSource,
  LearningSessionsContextSource,
  ProgressSummaryContextSource,
  RoadmapStructureContextSource,
} from '../modules/ai/services/context-sources';

jest.mock('../lib/prisma', () => ({
  __esModule: true,
  default: {
    roadmap: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    learningSession: {
      aggregate: jest.fn(),
      findMany: jest.fn(),
    },
    skill: {
      groupBy: jest.fn(),
    },
    goal: {
      findMany: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  roadmap: { findFirst: jest.Mock; findMany: jest.Mock };
  learningSession: { aggregate: jest.Mock; findMany: jest.Mock };
  skill: { groupBy: jest.Mock };
  goal: { findMany: jest.Mock };
};

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ROADMAP_ID = '33333333-3333-4333-8333-333333333333';

describe('Proodos AI Context Retrieval Foundation (Milestone 2.2.1)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('analyzeQueryIntent', () => {
    it('avoids accidental substring matching on unrelated words like status or state', () => {
      const intent = analyzeQueryIntent('What is the current status of this state machine?');
      expect(intent.progress).toBe(false);
      expect(intent.isAmbiguous).toBe(true);
    });

    it('supports multiple combined intents in a single question', () => {
      const intent = analyzeQueryIntent('How is my roadmap progress and goal deadline this week?');
      expect(intent.roadmap).toBe(true);
      expect(intent.progress).toBe(true);
      expect(intent.goals).toBe(true);
      expect(intent.isAmbiguous).toBe(false);
    });

    it('enables includeSessionNotes only when user explicitly asks about notes/reflections', () => {
      const withoutNotes = analyzeQueryIntent('How many study sessions did I do?');
      expect(withoutNotes.sessions).toBe(true);
      expect(withoutNotes.includeSessionNotes).toBe(false);

      const withNotes = analyzeQueryIntent('What did I write in my session notes?');
      expect(withNotes.sessions).toBe(true);
      expect(withNotes.includeSessionNotes).toBe(true);
    });
  });

  describe('Ownership isolation & data retrieval', () => {
    it('enforces userId in every context source query', async () => {
      mockedPrisma.roadmap.findMany.mockResolvedValue([]);
      mockedPrisma.learningSession.aggregate.mockResolvedValue({
        _sum: { durationMinutes: 0 },
        _count: { _all: 0 },
      });
      mockedPrisma.learningSession.findMany.mockResolvedValue([]);
      mockedPrisma.skill.groupBy.mockResolvedValue([]);
      mockedPrisma.goal.findMany.mockResolvedValue([]);

      const intent = analyzeQueryIntent('Show my roadmap, progress, goals, and recent sessions');
      const req = { userId: USER_ID, roadmapId: null, query: 'test', intent };

      await new RoadmapStructureContextSource().fetchContext(req);
      await new ProgressSummaryContextSource().fetchContext(req);
      await new GoalsContextSource().fetchContext(req);
      await new LearningSessionsContextSource().fetchContext(req);

      expect(mockedPrisma.roadmap.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: USER_ID }) })
      );
      expect(mockedPrisma.learningSession.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: USER_ID }) })
      );
      expect(mockedPrisma.skill.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { category: { roadmap: { userId: USER_ID } } },
        })
      );
      expect(mockedPrisma.goal.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: USER_ID }) })
      );
      expect(mockedPrisma.learningSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: USER_ID }) })
      );
    });

    it('excludes session notes by default and includes truncated notes only when requested', async () => {
      mockedPrisma.learningSession.findMany.mockResolvedValue([
        {
          startedAt: new Date(),
          durationMinutes: 45,
          notes: 'A'.repeat(200),
          skill: { title: 'Indexes', category: { name: 'PostgreSQL' } },
        },
      ]);

      const source = new LearningSessionsContextSource();

      const withoutNotesRes = await source.fetchContext({
        userId: USER_ID,
        intent: analyzeQueryIntent('Show my recent sessions'),
      });
      const firstSelect = mockedPrisma.learningSession.findMany.mock.calls[0][0].select;
      expect(firstSelect.notes).toBeUndefined();
      expect(withoutNotesRes.text).not.toContain('Note:');

      const withNotesRes = await source.fetchContext({
        userId: USER_ID,
        intent: analyzeQueryIntent('What did I write in my session notes?'),
      });
      const secondSelect = mockedPrisma.learningSession.findMany.mock.calls[1][0].select;
      expect(secondSelect.notes).toBe(true);
      expect(withNotesRes.text).toContain('Note:');
      expect(withNotesRes.text).not.toContain('A'.repeat(121));
    });

    it('groups multiple sessions on the same calendar day as 1 study day for streak calculation', async () => {
      const now = new Date();
      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      mockedPrisma.learningSession.aggregate
        .mockResolvedValueOnce({ _sum: { durationMinutes: 60 } })
        .mockResolvedValueOnce({ _sum: { durationMinutes: 90 }, _count: { _all: 3 } })
        .mockResolvedValueOnce({ _sum: { durationMinutes: 90 }, _count: { _all: 3 } });
      mockedPrisma.learningSession.findMany.mockResolvedValue([
        { startedAt: now },
        { startedAt: now },
        { startedAt: yesterday },
      ]);
      mockedPrisma.skill.groupBy.mockResolvedValue([
        { status: 'COMPLETED', _count: { _all: 2 } },
      ]);

      const res = await new ProgressSummaryContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        intent: analyzeQueryIntent('How is my progress and streak?'),
      });

      expect(res.status).toBe('OK');
      expect(res.text).toContain('across 2 study days');
      expect(res.text).toContain('Current streak: 2 day(s)');
    });
  });

  describe('Failure resilience & dynamic context budget', () => {
    it('distinguishes DB errors from empty data and warns the assistant without failing', async () => {
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const builder = new LearningContextBuilder([
        {
          name: 'roadmaps',
          fetchContext: async () => ({
            sourceName: 'roadmaps',
            status: 'OK',
            priority: 100,
            text: '[Selected Roadmap: Backend]\nProgress: 50%',
          }),
        },
        {
          name: 'goals',
          fetchContext: async () => {
            throw new Error('DB connection timeout');
          },
        },
      ]);

      const result = await builder.buildContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'How am I doing?',
      });

      expect(result.unavailableSources).toEqual(['goals']);
      expect(result.contextText).toContain('[Selected Roadmap: Backend]');
      expect(result.contextText).toContain('temporarily unavailable (goals)');
      consoleSpy.mockRestore();
    });

    it('preserves base assistant instructions and caps retrieved context to remaining budget', async () => {
      const maxSystemChars = 1200;
      const base = buildBaseAssistantInstructions();
      const budget = calculateAvailableContextBudget(maxSystemChars);

      const builder = new LearningContextBuilder([
        {
          name: 'roadmaps',
          fetchContext: async () => ({
            sourceName: 'roadmaps',
            status: 'OK',
            priority: 100,
            text: 'R'.repeat(800),
          }),
        },
        {
          name: 'goals',
          fetchContext: async () => ({
            sourceName: 'goals',
            status: 'OK',
            priority: 50,
            text: 'G'.repeat(800),
          }),
        },
      ]);

      const result = await builder.buildContext({
        userId: USER_ID,
        query: 'Help me',
        maxContextChars: budget,
      });

      const fullPrompt = buildAssistantSystemPrompt({
        learningContextText: result.contextText,
      });

      expect(fullPrompt).toContain(base);
      expect(fullPrompt.length).toBeLessThanOrEqual(maxSystemChars);
    });
  });
});
