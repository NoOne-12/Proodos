import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../lib/prisma';
import { aiRateLimiter } from '../modules/ai/ai.routes';

jest.mock('../lib/prisma', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    roadmap: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  $transaction: jest.Mock;
  roadmap: {
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
  };
};

const TEST_JWT_SECRET = 'test-jwt-secret-for-proodos-ai';
const TEST_USER_ID = 'user-123-uuid';

function makeAuthToken(userId = TEST_USER_ID): string {
  return jwt.sign({ userId }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

function buildValidAIDraft() {
  return {
    title: 'Full-Stack Web Development',
    description: 'A structured 4-month plan covering React, TypeScript, Node.js, and PostgreSQL.',
    dailyTargetMinutes: 180,
    estimatedDurationWeeks: 16,
    suggestedMilestones: [
      'Build a responsive React + TypeScript frontend',
      'Design and query a PostgreSQL database with Prisma',
      'Deploy a tested full-stack application',
    ],
    expectedOutcomes: [
      'Confidently build full-stack TypeScript web applications',
      'Write automated backend and integration tests',
    ],
    categories: [
      {
        name: 'Frontend Engineering',
        description: 'Modern React with TypeScript',
        order: 1,
        skills: [
          {
            title: 'React Fundamentals',
            description: 'Components, hooks, and state management',
            order: 1,
            estimatedMinutes: 600,
          },
          {
            title: 'TypeScript for React',
            description: 'Strict typing for props, state, and APIs',
            order: 2,
            estimatedMinutes: 480,
          },
        ],
      },
      {
        name: 'Backend & Persistence',
        description: 'Express, Prisma, and PostgreSQL',
        order: 2,
        skills: [
          {
            title: 'Node.js & Express APIs',
            description: 'REST routing, middleware, and Zod validation',
            order: 1,
            estimatedMinutes: 540,
          },
          {
            title: 'PostgreSQL & Prisma ORM',
            description: 'Schema modeling, relations, and transactions',
            order: 2,
            estimatedMinutes: 540,
          },
        ],
      },
    ],
  };
}

describe('Proodos AI Roadmap Generator API', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      JWT_SECRET: TEST_JWT_SECRET,
      AI_PROVIDER: 'openai',
      AI_API_KEY: 'test-ai-api-key',
      AI_MODEL: 'gpt-4o-mini',
    };
    aiRateLimiter.reset();
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('1. generates a valid roadmap draft without saving to the database', async () => {
    const draft = buildValidAIDraft();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(draft) } }],
      }),
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({
        goal: 'I want to learn full-stack web development in four months with React, TypeScript, Node.js, and Prisma.',
        availableStudyTime: '3 hours daily',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.title).toBe('Full-Stack Web Development');
    expect(res.body.data.categories).toHaveLength(2);
    expect(res.body.data.categories[0].skills).toHaveLength(2);
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockedPrisma.roadmap.create).not.toHaveBeenCalled();
  });

  it('2. rejects invalid user input with 400', async () => {
    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'too short' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe('Validation Error');
  });

  it('3. handles malformed non-JSON AI output with 502', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'This is not valid JSON {{{' } }],
      }),
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn distributed systems and Go backend engineering.' });

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
  });

  it('4. returns 503 when AI credentials are missing', async () => {
    delete process.env.AI_API_KEY;
    const token = makeAuthToken();

    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn Python data engineering and SQL.' });

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/missing AI_API_KEY/i);
  });

  it('5. handles upstream provider HTTP errors cleanly with 502', async () => {
    process.env.AI_PROVIDER = 'gemini';
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'Upstream Gemini outage',
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn Rust systems programming and WebAssembly.' });

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/Gemini API request failed/i);
  });

  it('6. rejects unauthorized requests with 401', async () => {
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .send({ goal: 'Learn TypeScript and Express backend architecture.' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('7. rejects invalid generated categories (duplicate or empty) with 422', async () => {
    const invalidDraft = buildValidAIDraft();
    invalidDraft.categories[1].name = 'Frontend Engineering'; // Duplicate category name

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(invalidDraft) } }],
      }),
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn full-stack TypeScript development in four months.' });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/Duplicate category/i);
  });

  it('8. rejects invalid generated skills (duplicate skill in category) with 422', async () => {
    const invalidDraft = buildValidAIDraft();
    invalidDraft.categories[0].skills[1].title = 'React Fundamentals'; // Duplicate skill in same category

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(invalidDraft) } }],
      }),
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn full-stack TypeScript development in four months.' });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/Duplicate skill/i);
  });

  it('9. approves and saves roadmap with nested categories and skills inside a DB transaction', async () => {
    const txRoadmapCreate = jest.fn().mockResolvedValue({
      id: 'roadmap-1',
      userId: TEST_USER_ID,
      title: 'Full-Stack Web Development',
      categories: [
        { id: 'cat-1', name: 'Frontend Engineering', order: 1, skills: [{ id: 's1', title: 'React Fundamentals', order: 1 }] },
      ],
    });

    mockedPrisma.$transaction.mockImplementation(async (callback) =>
      callback({
        roadmap: { create: txRoadmapCreate },
      })
    );

    const token = makeAuthToken();
    const draft = buildValidAIDraft();
    const res = await request(app)
      .post('/api/roadmaps')
      .set('Cookie', [`token=${token}`])
      .send({
        title: draft.title,
        description: draft.description,
        dailyTargetMinutes: draft.dailyTargetMinutes,
        userId: 'spoofed-attacker-id', // Must be ignored in favor of authenticated userId
        categories: draft.categories,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(mockedPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(txRoadmapCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: TEST_USER_ID,
          title: draft.title,
          categories: expect.objectContaining({
            create: expect.arrayContaining([
              expect.objectContaining({ name: 'Frontend Engineering' }),
              expect.objectContaining({ name: 'Backend & Persistence' }),
            ]),
          }),
        }),
      })
    );
  });

  it('10. returns 500 when the database transaction fails during roadmap approval', async () => {
    mockedPrisma.$transaction.mockRejectedValue(new Error('Database transaction aborted'));

    const token = makeAuthToken();
    const draft = buildValidAIDraft();
    const res = await request(app)
      .post('/api/roadmaps')
      .set('Cookie', [`token=${token}`])
      .send({
        title: draft.title,
        description: draft.description,
        dailyTargetMinutes: draft.dailyTargetMinutes,
        categories: draft.categories,
      });

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/Database transaction aborted/i);
  });

  it('11. improves an existing draft via /api/ai/roadmaps/improve without saving to DB', async () => {
    const revisedDraft = buildValidAIDraft();
    revisedDraft.categories[0].skills.push({
      title: 'React Testing Library',
      description: 'Component and integration tests',
      order: 3,
      estimatedMinutes: 300,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(revisedDraft) } }],
      }),
    } as Response);

    const token = makeAuthToken();
    const res = await request(app)
      .post('/api/ai/roadmaps/improve')
      .set('Cookie', [`token=${token}`])
      .send({
        draft: buildValidAIDraft(),
        instructions: 'Add React Testing Library to Frontend Engineering.',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.categories[0].skills).toHaveLength(3);
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('12. enforces rate limiting on AI endpoints', async () => {
    process.env.AI_RATE_LIMIT_MAX = '20';
    const draft = buildValidAIDraft();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(draft) } }],
      }),
    } as Response);

    const token = makeAuthToken();
    for (let i = 0; i < 20; i++) {
      const okRes = await request(app)
        .post('/api/ai/roadmaps/generate')
        .set('Cookie', [`token=${token}`])
        .send({ goal: 'Learn full-stack TypeScript development in four months.' });
      expect(okRes.status).toBe(200);
    }

    const limitedRes = await request(app)
      .post('/api/ai/roadmaps/generate')
      .set('Cookie', [`token=${token}`])
      .send({ goal: 'Learn full-stack TypeScript development in four months.' });

    expect(limitedRes.status).toBe(429);
  });
});
