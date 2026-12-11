import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../lib/prisma';

jest.mock('../lib/prisma', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    roadmap: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    category: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    skill: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  $transaction: jest.Mock;
  roadmap: {
    findFirst: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  category: {
    create: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  skill: {
    create: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
};

const TEST_JWT_SECRET = 'test-jwt-secret-for-proodos-crud';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ROADMAP_ID = '33333333-3333-4333-8333-333333333333';
const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';
const SKILL_ID = '55555555-5555-4555-8555-555555555555';

function tokenFor(userId: string): string {
  return jwt.sign({ userId }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

describe('Existing Roadmap, Category, and Skill CRUD Regression Tests', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, JWT_SECRET: TEST_JWT_SECRET };
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('allows manual roadmap creation without categories', async () => {
    const txRoadmapCreate = jest.fn().mockResolvedValue({
      id: ROADMAP_ID,
      userId: USER_A,
      title: 'Manual Roadmap',
      dailyTargetMinutes: 45,
      categories: [],
    });

    mockedPrisma.$transaction.mockImplementation(async (cb) =>
      cb({
        roadmap: { create: txRoadmapCreate },
      })
    );

    const res = await request(app)
      .post('/api/roadmaps')
      .set('Cookie', [`token=${tokenFor(USER_A)}`])
      .send({ title: 'Manual Roadmap', dailyTargetMinutes: 45 });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.title).toBe('Manual Roadmap');
    expect(txRoadmapCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: USER_A, title: 'Manual Roadmap' }),
      })
    );
  });

  it('allows owner to update and delete a roadmap, and blocks non-owners', async () => {
    mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({ id: ROADMAP_ID, userId: USER_A });
    mockedPrisma.roadmap.update.mockResolvedValueOnce({
      id: ROADMAP_ID,
      userId: USER_A,
      title: 'Updated Roadmap',
    });

    const updateRes = await request(app)
      .put(`/api/roadmaps/${ROADMAP_ID}`)
      .set('Cookie', [`token=${tokenFor(USER_A)}`])
      .send({ title: 'Updated Roadmap' });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.title).toBe('Updated Roadmap');

    // Non-owner cannot update
    mockedPrisma.roadmap.findFirst.mockResolvedValueOnce(null);
    const forbiddenUpdate = await request(app)
      .put(`/api/roadmaps/${ROADMAP_ID}`)
      .set('Cookie', [`token=${tokenFor(USER_B)}`])
      .send({ title: 'Hijacked' });

    expect(forbiddenUpdate.status).toBe(404);
    expect(mockedPrisma.roadmap.update).toHaveBeenCalledTimes(1);

    // Owner can delete
    mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({ id: ROADMAP_ID, userId: USER_A });
    mockedPrisma.roadmap.delete.mockResolvedValueOnce({ id: ROADMAP_ID });

    const deleteRes = await request(app)
      .delete(`/api/roadmaps/${ROADMAP_ID}`)
      .set('Cookie', [`token=${tokenFor(USER_A)}`]);

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.success).toBe(true);
  });

  it('allows owner category/skill CRUD and blocks another user from creating/modifying them', async () => {
    // Create category as owner
    mockedPrisma.roadmap.findFirst.mockResolvedValueOnce({ id: ROADMAP_ID, userId: USER_A });
    mockedPrisma.category.create.mockResolvedValueOnce({
      id: CATEGORY_ID,
      roadmapId: ROADMAP_ID,
      name: 'Core',
      order: 1,
    });

    const createCat = await request(app)
      .post('/api/categories')
      .set('Cookie', [`token=${tokenFor(USER_A)}`])
      .send({ roadmapId: ROADMAP_ID, name: 'Core', order: 1 });

    expect(createCat.status).toBe(201);

    // User B cannot create category under User A's roadmap
    mockedPrisma.roadmap.findFirst.mockResolvedValueOnce(null);
    const blockedCat = await request(app)
      .post('/api/categories')
      .set('Cookie', [`token=${tokenFor(USER_B)}`])
      .send({ roadmapId: ROADMAP_ID, name: 'Injected', order: 2 });

    expect(blockedCat.status).toBe(404);

    // Create skill as owner
    mockedPrisma.category.findUnique.mockResolvedValueOnce({
      id: CATEGORY_ID,
      roadmap: { userId: USER_A },
    });
    mockedPrisma.skill.create.mockResolvedValueOnce({
      id: SKILL_ID,
      categoryId: CATEGORY_ID,
      title: 'HTTP Basics',
      order: 1,
    });

    const createSkill = await request(app)
      .post('/api/skills')
      .set('Cookie', [`token=${tokenFor(USER_A)}`])
      .send({ categoryId: CATEGORY_ID, title: 'HTTP Basics', order: 1 });

    expect(createSkill.status).toBe(201);

    // User B cannot update or delete User A's skill
    mockedPrisma.skill.findUnique.mockResolvedValueOnce({
      id: SKILL_ID,
      category: { roadmap: { userId: USER_A } },
    });
    const blockedSkillUpdate = await request(app)
      .put(`/api/skills/${SKILL_ID}`)
      .set('Cookie', [`token=${tokenFor(USER_B)}`])
      .send({ title: 'Tampered' });

    expect(blockedSkillUpdate.status).toBe(404);
    expect(mockedPrisma.skill.update).not.toHaveBeenCalled();
  });
});
