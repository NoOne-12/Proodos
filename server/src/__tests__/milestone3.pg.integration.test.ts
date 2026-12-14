import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@prisma/client';

const testDbUrl = process.env.TEST_DATABASE_URL || '';
const isSafeLocalDb =
  testDbUrl.includes('localhost') || testDbUrl.includes('127.0.0.1');
const shouldRun = Boolean(testDbUrl && isSafeLocalDb);

if (shouldRun) {
  process.env.DATABASE_URL = testDbUrl;
}

const describePg = shouldRun ? describe : describe.skip;

const TEST_JWT_SECRET = 'test-jwt-secret-pg-integration';

function tokenFor(userId: string): string {
  return jwt.sign({ userId }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

describePg('Milestone 3.0 Real PostgreSQL Integration Tests', () => {
  // Lazy-require after setting process.env.DATABASE_URL
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const app = require('../app').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const prisma: PrismaClient = require('../lib/prisma').default;

  const originalEnv = process.env;
  const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ROADMAP_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  const ROADMAP_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  const CAT_1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
  const CAT_2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
  const SKILL_1 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
  const SKILL_2 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
  const SKILL_3 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';
  const SKILL_R2 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';

  jest.setTimeout(30_000);

  beforeAll(() => {
    process.env = { ...originalEnv, JWT_SECRET: TEST_JWT_SECRET, DATABASE_URL: testDbUrl };
  });

  beforeEach(async () => {
    await prisma.learningSession.deleteMany({ where: { userId: USER_ID } });
    await prisma.goal.deleteMany({ where: { userId: USER_ID } });
    await prisma.skill.deleteMany({
      where: { category: { roadmap: { userId: USER_ID } } },
    });
    await prisma.category.deleteMany({
      where: { roadmap: { userId: USER_ID } },
    });
    await prisma.roadmap.deleteMany({ where: { userId: USER_ID } });
    await prisma.user.deleteMany({ where: { id: USER_ID } });

    await prisma.user.create({
      data: {
        id: USER_ID,
        name: 'PG Integration User',
        email: 'pg-int@proodos.local',
      },
    });

    await prisma.roadmap.createMany({
      data: [
        { id: ROADMAP_1, userId: USER_ID, title: 'Roadmap 1', status: 'ACTIVE' },
        { id: ROADMAP_2, userId: USER_ID, title: 'Roadmap 2', status: 'ACTIVE' },
      ],
    });

    await prisma.category.createMany({
      data: [
        { id: CAT_1, roadmapId: ROADMAP_1, name: 'Cat 1', order: 1 },
        { id: CAT_2, roadmapId: ROADMAP_2, name: 'Cat 2', order: 1 },
      ],
    });

    await prisma.skill.createMany({
      data: [
        { id: SKILL_1, categoryId: CAT_1, title: 'Skill 1', order: 1, status: 'NOT_STARTED' },
        { id: SKILL_2, categoryId: CAT_1, title: 'Skill 2', order: 2, status: 'NOT_STARTED' },
        { id: SKILL_3, categoryId: CAT_1, title: 'Skill 3', order: 3, status: 'NOT_STARTED' },
        { id: SKILL_R2, categoryId: CAT_2, title: 'Skill R2', order: 1, status: 'NOT_STARTED' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    process.env = originalEnv;
  });

  it('A & B: serializes concurrent completions of different skills and manual COUNT adjustments via FOR UPDATE', async () => {
    const countGoal = await prisma.goal.create({
      data: {
        userId: USER_ID,
        roadmapId: ROADMAP_1,
        title: 'Complete 5 skills',
        type: 'COUNT',
        targetValue: 5,
        currentValue: 0,
      },
    });

    // Concurrently complete 3 different skills + apply manual +2 adjustment
    const results = await Promise.all([
      request(app)
        .patch(`/api/skills/${SKILL_1}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
      request(app)
        .patch(`/api/skills/${SKILL_2}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
      request(app)
        .patch(`/api/skills/${SKILL_3}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
      request(app)
        .put(`/api/goals/${countGoal.id}`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ incrementBy: 2 }),
    ]);

    results.forEach((r) => expect(r.status).toBe(200));

    const updatedGoal = await prisma.goal.findUnique({ where: { id: countGoal.id } });
    // 3 skills + 2 manual = 5 -> COMPLETED (AUTO)
    expect(updatedGoal?.currentValue).toBe(5);
    expect(updatedGoal?.status).toBe('COMPLETED');
    expect(updatedGoal?.completionSource).toBe('AUTO');

    // Revert one skill -> 4, ACTIVE (preserving manual +2!)
    const revertRes = await request(app)
      .patch(`/api/skills/${SKILL_1}/status`)
      .set('Cookie', [`token=${tokenFor(USER_ID)}`])
      .send({ status: 'IN_PROGRESS' });
    expect(revertRes.status).toBe(200);

    const afterRevert = await prisma.goal.findUnique({ where: { id: countGoal.id } });
    expect(afterRevert?.currentValue).toBe(4);
    expect(afterRevert?.status).toBe('ACTIVE');
  });

  it('A: handles concurrent duplicate completions of the same skill via FOR UPDATE OF s without double increment', async () => {
    const countGoal = await prisma.goal.create({
      data: {
        userId: USER_ID,
        roadmapId: ROADMAP_1,
        title: 'Count Goal',
        type: 'COUNT',
        targetValue: 5,
        currentValue: 0,
      },
    });

    const [r1, r2, r3] = await Promise.all([
      request(app)
        .patch(`/api/skills/${SKILL_1}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
      request(app)
        .patch(`/api/skills/${SKILL_1}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
      request(app)
        .patch(`/api/skills/${SKILL_1}/status`)
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send({ status: 'COMPLETED' }),
    ]);

    expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200]);

    const goal = await prisma.goal.findUnique({ where: { id: countGoal.id } });
    expect(goal?.currentValue).toBe(1);
  });

  it('C & E: reconciles DURATION goals across global, roadmap-specific, FAILED, MANUAL, LEGACY, and AUTO states', async () => {
    const goalCreatedAt = new Date(Date.now() - 120 * 60000);
    const beforeGoalStart = new Date(goalCreatedAt.getTime() - 60 * 60000);
    const afterGoalStart = new Date(goalCreatedAt.getTime() + 10 * 60000);

    const [globalGoal, r1Goal, r2Goal, failedGoal, legacyGoal, manualGoal] = await Promise.all([
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: null,
          title: 'Global Duration',
          type: 'DURATION',
          targetValue: 100,
          createdAt: goalCreatedAt,
        },
      }),
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: ROADMAP_1,
          title: 'R1 Duration',
          type: 'DURATION',
          targetValue: 60,
          createdAt: goalCreatedAt,
        },
      }),
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: ROADMAP_2,
          title: 'R2 Duration',
          type: 'DURATION',
          targetValue: 60,
          createdAt: goalCreatedAt,
        },
      }),
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: ROADMAP_1,
          title: 'Failed Duration',
          type: 'DURATION',
          targetValue: 30,
          status: 'FAILED',
          createdAt: goalCreatedAt,
        },
      }),
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: ROADMAP_1,
          title: 'Legacy Completed',
          type: 'DURATION',
          targetValue: 100,
          currentValue: 100,
          status: 'COMPLETED',
          completionSource: 'LEGACY',
          createdAt: goalCreatedAt,
        },
      }),
      prisma.goal.create({
        data: {
          userId: USER_ID,
          roadmapId: ROADMAP_1,
          title: 'Manual Completed',
          type: 'DURATION',
          targetValue: 100,
          currentValue: 20,
          status: 'COMPLETED',
          completionSource: 'MANUAL',
          createdAt: goalCreatedAt,
        },
      }),
    ]);

    // Pre-creation session: must NOT count toward DURATION goals
    await request(app)
      .post('/api/learning/sessions')
      .set('Cookie', [`token=${tokenFor(USER_ID)}`])
      .send({
        roadmapId: ROADMAP_1,
        startedAt: beforeGoalStart.toISOString(),
        endedAt: new Date(beforeGoalStart.getTime() + 45 * 60000).toISOString(),
        durationMinutes: 45,
      });

    // Qualifying session on R1: 60m -> completes R1 (AUTO)
    const createRes = await request(app)
      .post('/api/learning/sessions')
      .set('Cookie', [`token=${tokenFor(USER_ID)}`])
      .send({
        roadmapId: ROADMAP_1,
        startedAt: afterGoalStart.toISOString(),
        durationMinutes: 60,
      });
    expect(createRes.status).toBe(201);
    const sessionId = createRes.body.data.id;

    expect((await prisma.goal.findUnique({ where: { id: globalGoal.id } }))?.currentValue).toBe(60);
    expect((await prisma.goal.findUnique({ where: { id: r1Goal.id } }))?.status).toBe('COMPLETED');
    expect((await prisma.goal.findUnique({ where: { id: r1Goal.id } }))?.completionSource).toBe('AUTO');
    expect((await prisma.goal.findUnique({ where: { id: failedGoal.id } }))?.status).toBe('FAILED');
    expect((await prisma.goal.findUnique({ where: { id: legacyGoal.id } }))?.status).toBe('COMPLETED');
    expect((await prisma.goal.findUnique({ where: { id: manualGoal.id } }))?.status).toBe('COMPLETED');

    // Edit session: move from R1 -> R2 and change duration to 70m
    const patchRes = await request(app)
      .patch(`/api/learning/sessions/${sessionId}`)
      .set('Cookie', [`token=${tokenFor(USER_ID)}`])
      .send({ roadmapId: ROADMAP_2, skillId: null, durationMinutes: 70 });
    expect(patchRes.status).toBe(200);

    // R1 AUTO goal must demote back to ACTIVE (0m), R2 becomes COMPLETED (70m), Global becomes 70m
    // LEGACY & MANUAL goals remain COMPLETED
    expect((await prisma.goal.findUnique({ where: { id: r1Goal.id } }))?.currentValue).toBe(0);
    expect((await prisma.goal.findUnique({ where: { id: r1Goal.id } }))?.status).toBe('ACTIVE');
    expect((await prisma.goal.findUnique({ where: { id: r2Goal.id } }))?.currentValue).toBe(70);
    expect((await prisma.goal.findUnique({ where: { id: r2Goal.id } }))?.status).toBe('COMPLETED');
    expect((await prisma.goal.findUnique({ where: { id: globalGoal.id } }))?.currentValue).toBe(70);
    expect((await prisma.goal.findUnique({ where: { id: legacyGoal.id } }))?.status).toBe('COMPLETED');
    expect((await prisma.goal.findUnique({ where: { id: manualGoal.id } }))?.status).toBe('COMPLETED');

    // Delete session -> Global & R2 reconcile back to 0
    const delRes = await request(app)
      .delete(`/api/learning/sessions/${sessionId}`)
      .set('Cookie', [`token=${tokenFor(USER_ID)}`]);
    expect(delRes.status).toBe(200);

    expect((await prisma.goal.findUnique({ where: { id: globalGoal.id } }))?.currentValue).toBe(0);
    expect((await prisma.goal.findUnique({ where: { id: r2Goal.id } }))?.currentValue).toBe(0);
    expect((await prisma.goal.findUnique({ where: { id: r2Goal.id } }))?.status).toBe('ACTIVE');
  });

  it('D: enforces (userId, clientSessionId) idempotency under concurrent duplicate POST requests', async () => {
    const clientSessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const goal = await prisma.goal.create({
      data: {
        userId: USER_ID,
        roadmapId: ROADMAP_1,
        title: 'Idempotency Duration',
        type: 'DURATION',
        targetValue: 100,
        createdAt: new Date(Date.now() - 60 * 60000),
      },
    });

    const payload = {
      roadmapId: ROADMAP_1,
      skillId: SKILL_1,
      clientSessionId,
      startedAt: new Date(Date.now() - 35 * 60000).toISOString(),
      durationMinutes: 30,
    };

    const responses = await Promise.all([
      request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send(payload),
      request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send(payload),
      request(app)
        .post('/api/learning/sessions')
        .set('Cookie', [`token=${tokenFor(USER_ID)}`])
        .send(payload),
    ]);

    responses.forEach((r) => expect([200, 201]).toContain(r.status));

    const sessions = await prisma.learningSession.findMany({ where: { userId: USER_ID } });
    expect(sessions).toHaveLength(1);

    const updatedGoal = await prisma.goal.findUnique({ where: { id: goal.id } });
    expect(updatedGoal?.currentValue).toBe(30);
  });
});
