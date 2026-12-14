import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../lib/prisma';

jest.mock('../lib/prisma', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
    learningSession: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      aggregate: jest.fn(),
    },
    skill: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    roadmap: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    goal: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    notification: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  $transaction: jest.Mock;
  learningSession: {
    findUnique: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    aggregate: jest.Mock;
  };
  skill: {
    findUnique: jest.Mock;
    findMany: jest.Mock;
    update: jest.Mock;
  };
  roadmap: {
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  goal: {
    findFirst: jest.Mock;
    findMany: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  notification: {
    findMany: jest.Mock;
    create: jest.Mock;
  };
};

const TEST_JWT_SECRET = 'test-jwt-secret-milestone-3';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ROADMAP_1 = '33333333-3333-4333-8333-333333333331';
const ROADMAP_2 = '33333333-3333-4333-8333-333333333332';
const SKILL_1 = '55555555-5555-4555-8555-555555555551';
const SESSION_1 = '66666666-6666-4666-8666-666666666661';
const CLIENT_SESSION_1 = '77777777-7777-4777-8777-777777777771';
const GOAL_1 = '88888888-8888-4888-8888-888888888881';
const GOAL_2 = '88888888-8888-4888-8888-888888888882';

function tokenFor(userId: string): string {
  return jwt.sign({ userId }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

describe('Proodos Milestone 3.0 Backend Tests', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, JWT_SECRET: TEST_JWT_SECRET };
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('Session Association Modes, Validation & Idempotency', () => {
    it('creates a general study session (neither roadmapId nor skillId)', async () => {
      const txQueryRaw = jest.fn().mockResolvedValue([]);
      const txCreate = jest.fn().mockResolvedValue({
        id: SESSION_1,
        userId: USER_A,
        roadmapId: null,
        skillId: null,
        durationMinutes: 40,
      });

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: txQueryRaw,
          learningSession: { create: txCreate, aggregate: jest.fn() },
          goal: { update: jest.fn() },
        })
      );

      const startedAt = new Date(Date.now() - 45 * 60000).toISOString();
      const res = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({
          startedAt,
          durationMinutes: 40,
          notes: 'General reading',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.roadmapId).toBeNull();
      expect(res.body.data.skillId).toBeNull();
    });

    it('creates a roadmap-level session (roadmapId without skillId)', async () => {
      const txRoadmapFindFirst = jest.fn().mockResolvedValue({ id: ROADMAP_1 });
      const txQueryRaw = jest.fn().mockResolvedValue([]);
      const txCreate = jest.fn().mockResolvedValue({
        id: SESSION_1,
        userId: USER_A,
        roadmapId: ROADMAP_1,
        skillId: null,
        durationMinutes: 30,
      });

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: txQueryRaw,
          roadmap: { findFirst: txRoadmapFindFirst },
          learningSession: { create: txCreate, aggregate: jest.fn() },
          goal: { update: jest.fn() },
        })
      );

      const startedAt = new Date(Date.now() - 35 * 60000).toISOString();
      const res = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({
          roadmapId: ROADMAP_1,
          startedAt,
          durationMinutes: 30,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.roadmapId).toBe(ROADMAP_1);
      expect(res.body.data.skillId).toBeNull();
    });

    it('derives roadmapId when skillId is supplied without roadmapId and transitions NOT_STARTED skill', async () => {
      const txSkillFindUnique = jest.fn().mockResolvedValue({
        id: SKILL_1,
        status: 'NOT_STARTED',
        category: { roadmapId: ROADMAP_1, roadmap: { userId: USER_A } },
      });
      const txSkillUpdate = jest.fn().mockResolvedValue({ id: SKILL_1, status: 'IN_PROGRESS' });
      const txCreate = jest.fn().mockResolvedValue({
        id: SESSION_1,
        userId: USER_A,
        roadmapId: ROADMAP_1,
        skillId: SKILL_1,
        durationMinutes: 25,
      });

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([]),
          skill: { findUnique: txSkillFindUnique, update: txSkillUpdate },
          learningSession: { create: txCreate, aggregate: jest.fn() },
          goal: { update: jest.fn() },
        })
      );

      const startedAt = new Date(Date.now() - 30 * 60000).toISOString();
      const res = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ skillId: SKILL_1, startedAt, durationMinutes: 25 });

      expect(res.status).toBe(201);
      expect(txSkillUpdate).toHaveBeenCalledWith({
        where: { id: SKILL_1 },
        data: { status: 'IN_PROGRESS' },
      });
      expect(txCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ roadmapId: ROADMAP_1, skillId: SKILL_1 }),
        })
      );
    });

    it('rejects mismatched roadmapId and skillId with 400 and cross-user skill with 404', async () => {
      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          skill: {
            findUnique: jest.fn().mockResolvedValue({
              id: SKILL_1,
              status: 'IN_PROGRESS',
              category: { roadmapId: ROADMAP_1, roadmap: { userId: USER_A } },
            }),
          },
        })
      );

      const startedAt = new Date(Date.now() - 30 * 60000).toISOString();
      const mismatchRes = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ roadmapId: ROADMAP_2, skillId: SKILL_1, startedAt, durationMinutes: 20 });

      expect(mismatchRes.status).toBe(400);

      // Cross-user skill
      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          skill: {
            findUnique: jest.fn().mockResolvedValue({
              id: SKILL_1,
              status: 'IN_PROGRESS',
              category: { roadmapId: ROADMAP_1, roadmap: { userId: USER_B } },
            }),
          },
        })
      );

      const crossUserRes = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ skillId: SKILL_1, startedAt, durationMinutes: 20 });

      expect(crossUserRes.status).toBe(404);
    });

    it('rejects future-dated sessions and >720 minute sessions', async () => {
      const futureStart = new Date(Date.now() + 10_000).toISOString();
      const futureRes = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ startedAt: futureStart, durationMinutes: 30 });
      expect(futureRes.status).toBe(400);

      const validStart = new Date(Date.now() - 800 * 60000).toISOString();
      const overMaxRes = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ startedAt: validStart, durationMinutes: 721 });
      expect(overMaxRes.status).toBe(400);
    });

    it('accepts cross-midnight UTC sessions', async () => {
      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([]),
          learningSession: {
            create: jest.fn().mockResolvedValue({
              id: SESSION_1,
              userId: USER_A,
              durationMinutes: 40,
            }),
            aggregate: jest.fn(),
          },
          goal: { update: jest.fn() },
        })
      );

      const res = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({
          startedAt: '2026-12-10T23:40:00.000Z',
          endedAt: '2026-12-11T00:20:00.000Z',
          durationMinutes: 40,
        });

      expect(res.status).toBe(201);
    });

    it('handles P2002 idempotent duplicate submission without double-counting goals', async () => {
      const existingSession = {
        id: SESSION_1,
        userId: USER_A,
        clientSessionId: CLIENT_SESSION_1,
        durationMinutes: 45,
      };
      mockedPrisma.learningSession.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingSession);

      const p2002 = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      mockedPrisma.$transaction.mockRejectedValueOnce(p2002);

      const res = await request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({
          clientSessionId: CLIENT_SESSION_1,
          startedAt: new Date(Date.now() - 50 * 60000).toISOString(),
          durationMinutes: 45,
        });

      expect(res.status).toBe(200);
      expect(res.body.idempotent).toBe(true);
      expect(res.body.data.id).toBe(SESSION_1);
    });
  });

  describe('Session Edit, Delete & DURATION Goal Reconciliation', () => {
    it('reconciles both old and new roadmap scopes on PATCH and preserves LEGACY/FAILED goals', async () => {
      const txQueryRaw = jest.fn().mockResolvedValue([
        {
          id: GOAL_1,
          roadmapId: ROADMAP_1,
          targetValue: 100,
          currentValue: 120,
          baselineValue: -20, // negative baseline allowed
          status: 'ACTIVE',
          completionSource: null,
          createdAt: new Date('2026-12-01T00:00:00Z'),
        },
        {
          id: GOAL_2,
          roadmapId: ROADMAP_2,
          targetValue: 100,
          currentValue: 50,
          baselineValue: 0,
          status: 'COMPLETED',
          completionSource: 'LEGACY', // must NOT be demoted
          createdAt: new Date('2026-12-01T00:00:00Z'),
        },
      ]);
      const txGoalUpdate = jest.fn().mockResolvedValue({});
      const txAgg = jest
        .fn()
        .mockResolvedValueOnce({ _sum: { durationMinutes: 10 } }) // -20 + 10 = -10 -> clamped to 0
        .mockResolvedValueOnce({ _sum: { durationMinutes: 30 } });

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: txQueryRaw,
          roadmap: { findFirst: jest.fn().mockResolvedValue({ id: ROADMAP_2 }) },
          learningSession: {
            findFirst: jest.fn().mockResolvedValue({
              id: SESSION_1,
              userId: USER_A,
              roadmapId: ROADMAP_1,
              skillId: null,
              startedAt: new Date('2026-12-10T10:00:00Z'),
              endedAt: new Date('2026-12-10T11:00:00Z'),
              durationMinutes: 60,
              notes: null,
            }),
            update: jest.fn().mockResolvedValue({ id: SESSION_1, roadmapId: ROADMAP_2, durationMinutes: 30 }),
            aggregate: txAgg,
          },
          goal: { update: txGoalUpdate },
        })
      );

      const res = await request(app)
        .patch(`/api/learning/sessions/${SESSION_1}`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ roadmapId: ROADMAP_2, skillId: null, durationMinutes: 30 });

      expect(res.status).toBe(200);
      expect(txGoalUpdate).toHaveBeenNthCalledWith(1, {
        where: { id: GOAL_1 },
        data: { currentValue: 0, status: 'ACTIVE', completionSource: null },
      });
      expect(txGoalUpdate).toHaveBeenNthCalledWith(2, {
        where: { id: GOAL_2 },
        data: { currentValue: 30, status: 'COMPLETED', completionSource: 'LEGACY' },
      });
    });

    it('reconciles DURATION goals on DELETE /learning/sessions/:id', async () => {
      const txDelete = jest.fn().mockResolvedValue({});
      const txQueryRaw = jest.fn().mockResolvedValue([]);

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: txQueryRaw,
          learningSession: {
            findFirst: jest.fn().mockResolvedValue({ id: SESSION_1, roadmapId: ROADMAP_1 }),
            delete: txDelete,
          },
        })
      );

      const res = await request(app)
        .delete(`/api/learning/sessions/${SESSION_1}`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`]);

      expect(res.status).toBe(200);
      expect(txDelete).toHaveBeenCalledWith({ where: { id: SESSION_1 } });
    });
  });

  describe('COUNT Goal Delta Preservation & Manual Adjustment Restrictions', () => {
    it('decrements COUNT goal by -1 on skill reversal while preserving manual progress', async () => {
      const txQueryRaw = jest
        .fn()
        // First queryRaw: Skill FOR UPDATE
        .mockResolvedValueOnce([
          { id: SKILL_1, status: 'COMPLETED', roadmapId: ROADMAP_1, ownerId: USER_A },
        ])
        // Second queryRaw: Goal FOR UPDATE (manual=2 + completed=3 => currentValue=5)
        .mockResolvedValueOnce([
          {
            id: GOAL_1,
            roadmapId: ROADMAP_1,
            targetValue: 6,
            currentValue: 5,
            baselineValue: 0,
            status: 'ACTIVE',
            completionSource: null,
            createdAt: new Date(),
          },
        ]);
      const txGoalUpdate = jest.fn().mockResolvedValue({});

      mockedPrisma.$transaction.mockImplementation(async (cb) =>
        cb({
          $queryRaw: txQueryRaw,
          skill: { update: jest.fn().mockResolvedValue({ id: SKILL_1, status: 'IN_PROGRESS' }) },
          goal: { update: txGoalUpdate },
        })
      );

      const res = await request(app)
        .patch(`/api/skills/${SKILL_1}/status`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ status: 'IN_PROGRESS' });

      expect(res.status).toBe(200);
      expect(txGoalUpdate).toHaveBeenCalledWith({
        where: { id: GOAL_1 },
        data: { currentValue: 4, status: 'ACTIVE', completionSource: null },
      });
    });

    it('rejects manual numeric adjustments on DURATION goals but allows atomic incrementBy on COUNT goals', async () => {
      mockedPrisma.$transaction.mockImplementationOnce(async (cb) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([
            {
              id: GOAL_1,
              userId: USER_A,
              type: 'DURATION',
              targetValue: 100,
              currentValue: 50,
              status: 'ACTIVE',
              completionSource: null,
              deadline: null,
            },
          ]),
        })
      );

      const durRes = await request(app)
        .put(`/api/goals/${GOAL_1}`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ incrementBy: 15 });
      expect(durRes.status).toBe(400);

      const txGoalUpdate = jest.fn().mockResolvedValue({ id: GOAL_2, currentValue: 3, status: 'ACTIVE' });
      mockedPrisma.$transaction.mockImplementationOnce(async (cb) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([
            {
              id: GOAL_2,
              userId: USER_A,
              type: 'COUNT',
              targetValue: 5,
              currentValue: 2,
              status: 'ACTIVE',
              completionSource: null,
              deadline: null,
            },
          ]),
          goal: { update: txGoalUpdate },
        })
      );

      const countRes = await request(app)
        .put(`/api/goals/${GOAL_2}`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ incrementBy: 1 });
      expect(countRes.status).toBe(200);
      expect(txGoalUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ currentValue: 3 }),
        })
      );
    });

    it('rejects changing Goal.type after creation with 400', async () => {
      mockedPrisma.$transaction.mockImplementationOnce(async (cb) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([
            {
              id: GOAL_2,
              userId: USER_A,
              type: 'COUNT',
              targetValue: 5,
              currentValue: 2,
              status: 'ACTIVE',
              completionSource: null,
              deadline: null,
            },
          ]),
        })
      );

      const res = await request(app)
        .put(`/api/goals/${GOAL_2}`)
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .send({ type: 'DURATION' });

      expect(res.status).toBe(400);
    });
  });

  describe('Multiple Active Roadmaps & IANA Timezone Dashboard Aggregation', () => {
    it('computes skill-weighted progress, summed dailyTargetMinutes, and respects X-Timezone', async () => {
      mockedPrisma.learningSession.findMany
        .mockResolvedValueOnce([
          // 2026-12-14T22:00:00Z is Dec 15 in Asia/Tokyo (+9), Dec 14 in UTC
          { startedAt: new Date('2026-12-14T22:00:00Z'), durationMinutes: 50 },
        ])
        .mockResolvedValueOnce([]);

      mockedPrisma.roadmap.findMany.mockResolvedValueOnce([
        {
          id: ROADMAP_1,
          title: 'RM 1',
          status: 'ACTIVE',
          dailyTargetMinutes: 30,
          targetDate: new Date('2026-12-20T00:00:00Z'),
          updatedAt: new Date('2026-12-10T00:00:00Z'),
          categories: [
            {
              name: 'Cat 1',
              skills: [
                { id: 's1', title: 'S1', status: 'COMPLETED', order: 1 },
                { id: 's2', title: 'S2', status: 'COMPLETED', order: 2 },
              ],
            },
          ],
        },
        {
          id: ROADMAP_2,
          title: 'RM 2',
          status: 'ACTIVE',
          dailyTargetMinutes: 45,
          targetDate: new Date('2026-12-25T00:00:00Z'),
          updatedAt: new Date('2026-12-11T00:00:00Z'),
          categories: [
            {
              name: 'Cat 2',
              skills: Array.from({ length: 8 }, (_, idx) => ({
                id: `s2-${idx}`,
                title: `S2-${idx}`,
                status: idx === 0 ? 'IN_PROGRESS' : 'NOT_STARTED',
                order: idx + 1,
              })),
            },
          ],
        },
      ]);

      const res = await request(app)
        .get('/api/dashboard')
        .set('Cookie', [`token=${tokenFor(USER_A)}`])
        .set('X-Timezone', 'Asia/Tokyo');

      expect(res.status).toBe(200);
      // Skill-weighted: 2 completed out of 10 total = 20% (NOT (100% + 0%)/2 = 50%)
      expect(res.body.data.overallProgress).toBe(20);
      // Summed daily targets: 30 + 45 = 75
      expect(res.body.data.todaysTarget).toBe(75);
      expect(res.body.data.activeRoadmapsCount).toBe(2);
      expect(res.body.data.recommendedSkill.id).toBe('s2-0');
    });

    it('handles zero active roadmaps gracefully with default 30m target', async () => {
      mockedPrisma.learningSession.findMany.mockResolvedValue([]);
      mockedPrisma.roadmap.findMany.mockResolvedValueOnce([]);

      const res = await request(app)
        .get('/api/dashboard')
        .set('Cookie', [`token=${tokenFor(USER_A)}`]);

      expect(res.status).toBe(200);
      expect(res.body.data.todaysTarget).toBe(30);
      expect(res.body.data.overallProgress).toBe(0);
      expect(res.body.data.activeRoadmapsCount).toBe(0);
      expect(res.body.data.recommendedSkill).toBeNull();
    });

    it('evaluates notifications across all ACTIVE roadmaps', async () => {
      mockedPrisma.notification.findMany.mockResolvedValue([]);
      mockedPrisma.learningSession.findMany.mockResolvedValue([
        { startedAt: new Date(), durationMinutes: 80 },
      ]);
      mockedPrisma.roadmap.findMany.mockResolvedValue([
        {
          id: ROADMAP_1,
          title: 'RM 1',
          dailyTargetMinutes: 30,
          categories: [{ skills: [{ status: 'COMPLETED' }] }],
        },
        {
          id: ROADMAP_2,
          title: 'RM 2',
          dailyTargetMinutes: 40,
          categories: [{ skills: [{ status: 'COMPLETED' }] }],
        },
      ]);
      mockedPrisma.notification.create.mockResolvedValue({});

      const res = await request(app)
        .get('/api/notifications')
        .set('Cookie', [`token=${tokenFor(USER_A)}`]);

      expect(res.status).toBe(200);
      // 1 daily target notification (80 >= 70) + 2 roadmap completion notifications
      expect(mockedPrisma.notification.create).toHaveBeenCalledTimes(3);
    });
  });
});
