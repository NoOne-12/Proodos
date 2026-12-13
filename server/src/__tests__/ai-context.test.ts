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
    it('avoids accidental substring matching and broad words like which or left', () => {
      const intent = analyzeQueryIntent('What is the current status of this state machine?');
      expect(intent.progress).toBe(false);
      expect(intent.isAmbiguous).toBe(true);

      const broad = analyzeQueryIntent('Which one was left on the table?');
      expect(broad.roadmap).toBe(false);
      expect(broad.progress).toBe(false);
      expect(broad.goals).toBe(false);
      expect(broad.sessions).toBe(false);
      expect(broad.isAmbiguous).toBe(true);
    });

    it('detects high-signal completion, deadline, and study history keywords', () => {
      const completionIntent = analyzeQueryIntent('What is done and what is remaining or overdue?');
      expect(completionIntent.progress).toBe(true);
      expect(completionIntent.isAmbiguous).toBe(false);

      const dueIntent = analyzeQueryIntent('When is my target due?');
      expect(dueIntent.goals).toBe(true);

      const studiedIntent = analyzeQueryIntent('What have I studied yesterday?');
      expect(studiedIntent.sessions).toBe(true);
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
      const maxSystemChars = 2000;
      const base = buildBaseAssistantInstructions();
      const budget = calculateAvailableContextBudget(maxSystemChars);

      expect(calculateAvailableContextBudget(4000)).toBeGreaterThanOrEqual(2500);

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
      expect(result.contextText).toContain('[Context Metadata]');
      expect(result.contextText).toContain('... [truncated]');
    });

    it('reports independent empty states per source without conflating them with errors', async () => {
      mockedPrisma.roadmap.findMany.mockResolvedValue([]);
      mockedPrisma.learningSession.aggregate.mockResolvedValue({
        _sum: { durationMinutes: 0 },
        _count: { _all: 0 },
      });
      mockedPrisma.learningSession.findMany.mockResolvedValue([]);
      mockedPrisma.skill.groupBy.mockResolvedValue([]);
      mockedPrisma.goal.findMany.mockResolvedValue([]);

      const intent = analyzeQueryIntent('Show my roadmap, progress, goals, and sessions');
      const req = { userId: USER_ID, roadmapId: null, query: 'test', intent };

      const [rm, prog, goals, sess] = await Promise.all([
        new RoadmapStructureContextSource().fetchContext(req),
        new ProgressSummaryContextSource().fetchContext(req),
        new GoalsContextSource().fetchContext(req),
        new LearningSessionsContextSource().fetchContext(req),
      ]);

      expect(rm.status).toBe('EMPTY');
      expect(rm.text).toContain('No active roadmaps found.');
      expect(prog.status).toBe('EMPTY');
      expect(prog.text).toContain('No learning sessions or skills recorded yet.');
      expect(goals.status).toBe('EMPTY');
      expect(goals.text).toContain('No active goals recorded.');
      expect(sess.status).toBe('EMPTY');
      expect(sess.text).toContain('No learning sessions recorded in the last 30 days.');
    });

    it('tags global goals and identifies session roadmaps in General Study mode', async () => {
      mockedPrisma.goal.findMany.mockResolvedValue([
        {
          title: 'Study 5h/week',
          type: 'WEEKLY_MINUTES',
          targetValue: 300,
          currentValue: 120,
          deadline: null,
          roadmap: null,
        },
        {
          title: 'Finish Backend',
          type: 'ROADMAP_COMPLETION',
          targetValue: 10,
          currentValue: 4,
          deadline: new Date('2026-12-20T00:00:00Z'),
          roadmap: { title: 'Backend' },
        },
      ]);
      mockedPrisma.learningSession.findMany.mockResolvedValue([
        {
          startedAt: new Date('2026-12-12T10:00:00Z'),
          durationMinutes: 45,
          skill: {
            title: 'Indexes',
            category: { name: 'PostgreSQL', roadmap: { title: 'Backend' } },
          },
        },
      ]);

      const intent = analyzeQueryIntent('Show my goals and recent sessions');
      const goalsRes = await new GoalsContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: null,
        intent,
      });
      const sessRes = await new LearningSessionsContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: null,
        intent,
      });

      expect(goalsRes.text).toContain('Study 5h/week [Global]');
      expect(goalsRes.text).toContain('Finish Backend [Backend]');
      expect(sessRes.text).toContain('[Roadmap: Backend]');
    });

    it('uses reliable N+1 detection so exact limits do not falsely report truncation', async () => {
      const makeRoadmap = (i: number) => ({
        title: `Roadmap ${i}`,
        dailyTargetMinutes: 30,
        categories: [],
      });

      // Exactly 3 roadmaps -> no truncation note
      mockedPrisma.roadmap.findMany.mockResolvedValueOnce([makeRoadmap(1), makeRoadmap(2), makeRoadmap(3)]);
      const exactRes = await new RoadmapStructureContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: null,
        intent: analyzeQueryIntent('Show my roadmaps'),
      });
      expect(exactRes.text).not.toContain('additional active roadmaps');

      // 4 roadmaps returned (limit 3 + 1) -> truncation note shown
      mockedPrisma.roadmap.findMany.mockResolvedValueOnce([
        makeRoadmap(1),
        makeRoadmap(2),
        makeRoadmap(3),
        makeRoadmap(4),
      ]);
      const moreRes = await new RoadmapStructureContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: null,
        intent: analyzeQueryIntent('Show my roadmaps'),
      });
      expect(moreRes.text).toContain('additional active roadmaps exist');
    });

    it('detects skillHelp and planning intents without breaking ambiguous queries', () => {
      const helpIntent = analyzeQueryIntent('I am stuck, can you break down this skill and suggest exercises?');
      expect(helpIntent.skillHelp).toBe(true);
      expect(helpIntent.isAmbiguous).toBe(false);

      const planIntent = analyzeQueryIntent('Is my daily schedule realistic for my deadline?');
      expect(planIntent.planning).toBe(true);
      expect(planIntent.goals).toBe(true);
      expect(planIntent.isAmbiguous).toBe(false);

      const ambiguous = analyzeQueryIntent('Hello there');
      expect(ambiguous.skillHelp).toBe(false);
      expect(ambiguous.planning).toBe(false);
      expect(ambiguous.isAmbiguous).toBe(true);
    });

    it('excludes Skill.notes by default and retrieves them only when explicitly requested', async () => {
      mockedPrisma.roadmap.findFirst.mockResolvedValue({
        id: ROADMAP_ID,
        title: 'Backend',
        description: null,
        status: 'ACTIVE',
        dailyTargetMinutes: 45,
        targetDate: null,
        categories: [
          {
            name: 'Databases',
            skills: [
              {
                title: 'PostgreSQL Indexing',
                status: 'IN_PROGRESS',
                estimatedMinutes: 60,
                description: 'Learn B-Tree and GIN indexes',
                resourceUrl: 'https://www.postgresql.org/docs/current/indexes.html',
                notes: 'Personal reflection: B-tree vs hash index confused me.',
              },
            ],
          },
        ],
      });

      const source = new RoadmapStructureContextSource();

      const withoutNotes = await source.fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'I am stuck on PostgreSQL Indexing, any resources?',
        intent: analyzeQueryIntent('I am stuck on PostgreSQL Indexing, any resources?'),
      });
      const firstSkillSelect =
        mockedPrisma.roadmap.findFirst.mock.calls[0][0].select.categories.select.skills.select;
      expect(firstSkillSelect.notes).toBeUndefined();
      expect(withoutNotes.text).toContain('User-recorded resource URL (unverified): https://www.postgresql.org/docs/current/indexes.html');
      expect(withoutNotes.text).toContain('Description: Learn B-Tree and GIN indexes');
      expect(withoutNotes.text).not.toContain('Personal reflection:');

      const withNotes = await source.fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'What did I write in my skill notes for PostgreSQL Indexing?',
        intent: analyzeQueryIntent('What did I write in my skill notes for PostgreSQL Indexing?'),
      });
      const secondSkillSelect =
        mockedPrisma.roadmap.findFirst.mock.calls[1][0].select.categories.select.skills.select;
      expect(secondSkillSelect.notes).toBe(true);
      expect(withNotes.text).toContain('User Notes: Personal reflection: B-tree vs hash index confused me.');
    });

    it('surfaces multiple IN_PROGRESS skills, ordered categories, and partial/missing/past targetDate math', async () => {
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
      mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
        id: ROADMAP_ID,
        title: 'Fullstack',
        description: null,
        status: 'ACTIVE',
        dailyTargetMinutes: 30,
        targetDate: yesterday,
        categories: [
          {
            name: 'Frontend',
            skills: [
              { title: 'HTML', status: 'COMPLETED', estimatedMinutes: 30, description: null, resourceUrl: null },
              { title: 'React Hooks', status: 'IN_PROGRESS', estimatedMinutes: 90, description: 'State & effects', resourceUrl: null },
            ],
          },
          {
            name: 'Backend',
            skills: [
              { title: 'REST APIs', status: 'IN_PROGRESS', estimatedMinutes: null, description: null, resourceUrl: null },
              { title: 'Auth', status: 'NOT_STARTED', estimatedMinutes: 60, description: null, resourceUrl: null },
            ],
          },
        ],
      });

      const res = await new RoadmapStructureContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'What should I study next?',
        intent: analyzeQueryIntent('What should I study next?'),
      });

      expect(res.text).toContain('Categories (in order): 1. Frontend (1/2, 1 in progress) | 2. Backend (0/2, 1 in progress)');
      expect(res.text).toContain('Remaining workload (estimated): 150 min across 2/3 remaining skills (1 without estimates)');
      expect(res.text).toContain('overdue by 1 day(s)');
      expect(res.text).toContain('React Hooks (Frontend, #2/2) | Status: IN_PROGRESS | Est: 90 min');
      expect(res.text).toContain('REST APIs (Backend, #1/2) | Status: IN_PROGRESS | Est: unestimated');
    });

    it('computes 7-day and 30-day recorded study pace in ProgressSummaryContextSource', async () => {
      const now = new Date();
      mockedPrisma.learningSession.aggregate
        .mockResolvedValueOnce({ _sum: { durationMinutes: 30 } })
        .mockResolvedValueOnce({ _sum: { durationMinutes: 210 }, _count: { _all: 4 } })
        .mockResolvedValueOnce({ _sum: { durationMinutes: 600 }, _count: { _all: 10 } });
      mockedPrisma.learningSession.findMany.mockResolvedValue([{ startedAt: now }]);
      mockedPrisma.skill.groupBy.mockResolvedValue([
        { status: 'IN_PROGRESS', _count: { _all: 1 } },
      ]);

      const res = await new ProgressSummaryContextSource().fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        intent: analyzeQueryIntent('Is my study pace realistic?'),
      });

      expect(res.text).toContain('Recorded study pace: 30 min/day (7d avg) | 20 min/day (30d avg, 600 min/active study day)');
    });

    it('handles UTC-midnight targetDate consistently as due today (daysRemaining = 0)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-13T12:00:00.000Z'));
      try {
        mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
          id: ROADMAP_ID,
          title: 'Timezone Check',
          description: null,
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: new Date('2026-12-13T00:00:00.000Z'),
          categories: [
            {
              name: 'Core',
              skills: [
                { title: 'Skill A', status: 'NOT_STARTED', estimatedMinutes: 60, description: null, resourceUrl: null },
              ],
            },
          ],
        });

        const res = await new RoadmapStructureContextSource().fetchContext({
          userId: USER_ID,
          roadmapId: ROADMAP_ID,
          query: 'Am I on track?',
          intent: analyzeQueryIntent('Am I on track?'),
        });

        expect(res.text).toContain('Target date: 2026-12-13 (due today)');
      } finally {
        jest.useRealTimers();
      }
    });

    it('handles planning edge cases: all estimated, zero remaining, all unestimated, and missing targetDate', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-13T12:00:00.000Z'));
      try {
        // 1. All remaining skills estimated + future targetDate
        mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
          id: ROADMAP_ID,
          title: 'All Estimated',
          description: null,
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: new Date('2026-12-23T00:00:00.000Z'),
          categories: [
            {
              name: 'Core',
              skills: [
                { title: 'S1', status: 'NOT_STARTED', estimatedMinutes: 100, description: null, resourceUrl: null },
                { title: 'S2', status: 'IN_PROGRESS', estimatedMinutes: 200, description: null, resourceUrl: null },
              ],
            },
          ],
        });
        const allEst = await new RoadmapStructureContextSource().fetchContext({
          userId: USER_ID,
          roadmapId: ROADMAP_ID,
          intent: analyzeQueryIntent('Is my schedule realistic?'),
        });
        expect(allEst.text).toContain('Remaining workload (estimated): 300 min across 2/2 remaining skills (0 without estimates)');
        expect(allEst.text).toContain('Target date: 2026-12-23 (10 day(s) remaining) | Required pace (estimated skills): ~30 min/day');
        expect(allEst.text).not.toContain('partial estimate');

        // 2. Zero remaining workload (all COMPLETED) + future targetDate
        mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
          id: ROADMAP_ID,
          title: 'Completed Roadmap',
          description: null,
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: new Date('2026-12-23T00:00:00.000Z'),
          categories: [
            {
              name: 'Core',
              skills: [
                { title: 'S1', status: 'COMPLETED', estimatedMinutes: 60, description: null, resourceUrl: null },
              ],
            },
          ],
        });
        const zeroRem = await new RoadmapStructureContextSource().fetchContext({
          userId: USER_ID,
          roadmapId: ROADMAP_ID,
          intent: analyzeQueryIntent('How much is left?'),
        });
        expect(zeroRem.text).toContain('0 remaining skills');
        expect(zeroRem.text).toContain('All skills in this roadmap are completed.');

        // 3. All remaining skills unestimated + future targetDate
        mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
          id: ROADMAP_ID,
          title: 'Unestimated',
          description: null,
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: new Date('2026-12-23T00:00:00.000Z'),
          categories: [
            {
              name: 'Core',
              skills: [
                { title: 'S1', status: 'NOT_STARTED', estimatedMinutes: null, description: null, resourceUrl: null },
              ],
            },
          ],
        });
        const allUnest = await new RoadmapStructureContextSource().fetchContext({
          userId: USER_ID,
          roadmapId: ROADMAP_ID,
          intent: analyzeQueryIntent('Can I finish on time?'),
        });
        expect(allUnest.text).toContain('Remaining effort cannot be estimated (no skill time estimates)');

        // 4. Missing targetDate
        mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({
          id: ROADMAP_ID,
          title: 'No Deadline',
          description: null,
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: null,
          categories: [
            {
              name: 'Core',
              skills: [
                { title: 'S1', status: 'NOT_STARTED', estimatedMinutes: 60, description: null, resourceUrl: null },
              ],
            },
          ],
        });
        const noDate = await new RoadmapStructureContextSource().fetchContext({
          userId: USER_ID,
          roadmapId: ROADMAP_ID,
          intent: analyzeQueryIntent('What is my target date?'),
        });
        expect(noDate.text).toContain('Target date: Not set');
      } finally {
        jest.useRealTimers();
      }
    });

    it('falls back to ordered NOT_STARTED skills when none are IN_PROGRESS, and retrieves COMPLETED only when matched', async () => {
      mockedPrisma.roadmap.findFirst.mockResolvedValue({
        id: ROADMAP_ID,
        title: 'Ordered Path',
        description: null,
        status: 'ACTIVE',
        dailyTargetMinutes: 30,
        targetDate: null,
        categories: [
          {
            name: 'Foundations',
            skills: [
              { title: 'HTTP Basics', status: 'COMPLETED', estimatedMinutes: 30, description: 'Requests & responses', resourceUrl: null },
              { title: 'REST Principles', status: 'NOT_STARTED', estimatedMinutes: 45, description: 'Resources & verbs', resourceUrl: null },
            ],
          },
          {
            name: 'Persistence',
            skills: [
              { title: 'SQL Queries', status: 'NOT_STARTED', estimatedMinutes: 60, description: 'SELECT & JOIN', resourceUrl: null },
            ],
          },
        ],
      });

      const source = new RoadmapStructureContextSource();

      // Next step query -> falls back to NOT_STARTED in order; excludes COMPLETED from Focus Skill Details
      const nextRes = await source.fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'What should I study next?',
        intent: analyzeQueryIntent('What should I study next?'),
      });
      expect(nextRes.text).toContain('- REST Principles (Foundations, #2/2) | Status: NOT_STARTED');
      expect(nextRes.text).toContain('- SQL Queries (Persistence, #1/1) | Status: NOT_STARTED');
      expect(nextRes.text).not.toContain('- HTTP Basics (Foundations, #1/2)');

      // Explicit review query -> matches COMPLETED skill
      const reviewRes = await source.fetchContext({
        userId: USER_ID,
        roadmapId: ROADMAP_ID,
        query: 'Can we review HTTP Basics?',
        intent: analyzeQueryIntent('Can we review HTTP Basics?'),
      });
      expect(reviewRes.text).toContain('- HTTP Basics (Foundations, #1/2) | Status: COMPLETED');
    });

    it('preserves Context Availability Note and base instructions when all 4 sources fail or truncate', async () => {
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const failingBuilder = new LearningContextBuilder([
        { name: 'roadmaps', fetchContext: async () => ({ sourceName: 'roadmaps', status: 'ERROR', priority: 100, text: null }) },
        { name: 'progress', fetchContext: async () => ({ sourceName: 'progress', status: 'ERROR', priority: 95, text: null }) },
        { name: 'goals', fetchContext: async () => ({ sourceName: 'goals', status: 'ERROR', priority: 90, text: null }) },
        { name: 'sessions', fetchContext: async () => ({ sourceName: 'sessions', status: 'ERROR', priority: 85, text: null }) },
      ]);

      const allFail = await failingBuilder.buildContext({
        userId: USER_ID,
        query: 'How am I doing?',
      });
      expect(allFail.unavailableSources).toEqual(['roadmaps', 'progress', 'goals', 'sessions']);
      expect(allFail.contextText).toContain('temporarily unavailable (roadmaps, progress, goals, sessions)');

      // Truncated section + availability note together under tight budget
      const mixedBuilder = new LearningContextBuilder([
        { name: 'roadmaps', fetchContext: async () => ({ sourceName: 'roadmaps', status: 'OK', priority: 100, text: 'X'.repeat(900) }) },
        { name: 'goals', fetchContext: async () => ({ sourceName: 'goals', status: 'ERROR', priority: 90, text: null }) },
      ]);
      const budget = calculateAvailableContextBudget(2100);
      const mixed = await mixedBuilder.buildContext({
        userId: USER_ID,
        query: 'Roadmap and goals',
        maxContextChars: budget,
      });
      const fullPrompt = buildAssistantSystemPrompt({ learningContextText: mixed.contextText });
      expect(fullPrompt).toContain(buildBaseAssistantInstructions());
      expect(mixed.contextText).toContain('... [truncated]');
      expect(mixed.contextText).toContain('temporarily unavailable (goals)');
      expect(fullPrompt.length).toBeLessThanOrEqual(2100);
      consoleSpy.mockRestore();
    });
  });
});
