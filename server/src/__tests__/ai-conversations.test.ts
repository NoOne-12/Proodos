import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../lib/prisma';
import { aiRateLimiter } from '../modules/ai/ai.routes';
import { ContextWindowManager } from '../modules/ai/services/context-window';

jest.mock('../lib/prisma', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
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
    conversation: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    message: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  $transaction: jest.Mock;
  roadmap: { findFirst: jest.Mock; findMany: jest.Mock };
  learningSession: { aggregate: jest.Mock; findMany: jest.Mock };
  skill: { groupBy: jest.Mock };
  goal: { findMany: jest.Mock };
  conversation: {
    create: jest.Mock;
    findMany: jest.Mock;
    findFirst: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  message: {
    findFirst: jest.Mock;
    findMany: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
};

const TEST_JWT_SECRET = 'test-jwt-secret-for-proodos-ai';
const USER_A = '11111111-1111-4111-8111-111111111111';
const CONV_ID = '22222222-2222-4222-8222-222222222222';
const ROADMAP_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ROADMAP_ID = '44444444-4444-4444-8444-444444444444';

function makeAuthToken(userId = USER_A): string {
  return jwt.sign({ userId }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

describe('Proodos AI Persistent Conversations API', () => {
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

    mockedPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockedPrisma) => unknown) =>
      fn(mockedPrisma)
    );
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('1. rejects unauthenticated requests with 401', async () => {
    const res = await request(app).get('/api/ai/conversations');
    expect(res.status).toBe(401);
  });

  it('2. creates a new conversation and validates optional roadmap ownership', async () => {
    const created = {
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'New Conversation',
      isTitleCustom: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      _count: { messages: 0 },
    };

    mockedPrisma.roadmap.findFirst.mockResolvedValue({ id: ROADMAP_ID });
    mockedPrisma.conversation.create.mockResolvedValue(created);

    const res = await request(app)
      .post('/api/ai/conversations')
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ roadmapId: ROADMAP_ID });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.id).toBe(CONV_ID);
    expect(mockedPrisma.roadmap.findFirst).toHaveBeenCalledWith({
      where: { id: ROADMAP_ID, userId: USER_A },
      select: { id: true },
    });
  });

  it('3. rejects creating a conversation with another user’s roadmapId', async () => {
    mockedPrisma.roadmap.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/ai/conversations')
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ roadmapId: OTHER_ROADMAP_ID });

    expect(res.status).toBe(404);
    expect(mockedPrisma.conversation.create).not.toHaveBeenCalled();
  });

  it('4. lists conversations scoped to the authenticated user', async () => {
    const conversations = [
      {
        id: CONV_ID,
        userId: USER_A,
        roadmapId: null,
        title: 'TypeScript Generics',
        isTitleCustom: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        _count: { messages: 4 },
      },
    ];
    mockedPrisma.conversation.findMany.mockResolvedValue(conversations);

    const res = await request(app)
      .get('/api/ai/conversations')
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`]);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(mockedPrisma.conversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: USER_A },
        orderBy: { updatedAt: 'desc' },
      })
    );
  });

  it('5. retrieves conversation message history and enforces ownership (404 for other user)', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce(null);

    const denied = await request(app)
      .get(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`]);
    expect(denied.status).toBe(404);

    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'Study Plan',
      isTitleCustom: false,
      messages: [
        { id: 'm1', role: 'USER', status: 'COMPLETED', content: 'Hi', createdAt: new Date().toISOString() },
        { id: 'm2', role: 'ASSISTANT', status: 'COMPLETED', content: 'Hello!', createdAt: new Date().toISOString() },
      ],
    });

    const allowed = await request(app)
      .get(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`]);
    expect(allowed.status).toBe(200);
    expect(allowed.body.data.messages).toHaveLength(2);
  });

  it('6. renames a conversation (marking isTitleCustom: true) and deletes a conversation', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValue({ id: CONV_ID });
    mockedPrisma.conversation.update.mockResolvedValue({
      id: CONV_ID,
      title: 'My Custom Title',
      isTitleCustom: true,
    });

    const renameRes = await request(app)
      .patch(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ title: 'My Custom Title' });

    expect(renameRes.status).toBe(200);
    expect(renameRes.body.data.isTitleCustom).toBe(true);
    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ title: 'My Custom Title', isTitleCustom: true }),
      })
    );

    mockedPrisma.conversation.delete.mockResolvedValue({ id: CONV_ID });
    const deleteRes = await request(app)
      .delete(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`]);

    expect(deleteRes.status).toBe(200);
    expect(mockedPrisma.conversation.delete).toHaveBeenCalledWith({ where: { id: CONV_ID } });
  });

  it('7. sends a message, auto-titles conversation <= 60 chars, and persists USER + ASSISTANT messages', async () => {
    const now = new Date();
    const conv = {
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'New Conversation',
      isTitleCustom: false,
      createdAt: now,
      updatedAt: now,
    };

    mockedPrisma.conversation.findFirst.mockResolvedValue(conv);
    mockedPrisma.message.findFirst.mockResolvedValue(null);
    mockedPrisma.message.count.mockResolvedValue(0);

    const pendingUserMsg = {
      id: 'msg-user-1',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'PENDING',
      content: 'Can you explain how PostgreSQL indexes improve query performance in detail?',
      clientMessageId: 'client-uuid-1',
      createdAt: now,
    };
    mockedPrisma.message.create
      .mockResolvedValueOnce(pendingUserMsg)
      .mockResolvedValueOnce({
        id: 'msg-assistant-1',
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'Indexes work like a book index using B-trees...',
        clientMessageId: null,
        createdAt: new Date(now.getTime() + 100),
      });

    mockedPrisma.conversation.update.mockResolvedValue({
      ...conv,
      title: 'Can you explain how PostgreSQL indexes improve query...',
    });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({
      ...pendingUserMsg,
      status: 'COMPLETED',
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'Indexes work like a book index using B-trees...' } }],
      }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({
        content: 'Can you explain how PostgreSQL indexes improve query performance in detail?',
        clientMessageId: 'client-uuid-1',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.userMessage.status).toBe('COMPLETED');
    expect(res.body.data.assistantMessage.role).toBe('ASSISTANT');

    const firstTitleUpdate = mockedPrisma.conversation.update.mock.calls[0][0];
    expect(firstTitleUpdate.data.title.length).toBeLessThanOrEqual(60);
  });

  it('8. rejects message-level roadmapId belonging to another user before persisting or calling AI', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'Test',
      isTitleCustom: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockedPrisma.roadmap.findFirst.mockResolvedValue(null);
    global.fetch = jest.fn();

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Help me with this roadmap', roadmapId: OTHER_ROADMAP_ID });

    expect(res.status).toBe(404);
    expect(mockedPrisma.message.create).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('9. preserves USER message on provider failure and retries safely without duplicating USER message', async () => {
    const now = new Date();
    const conv = {
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'Retry Test',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    };
    const pendingMsg = {
      id: 'msg-user-retry',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'PENDING',
      content: 'Explain closures',
      clientMessageId: 'retry-key-1',
      createdAt: now,
    };

    // First attempt: provider fails
    mockedPrisma.conversation.findFirst.mockResolvedValue(conv);
    mockedPrisma.message.findFirst.mockResolvedValue(null);
    mockedPrisma.message.count.mockResolvedValue(0);
    mockedPrisma.message.create.mockResolvedValueOnce(pendingMsg);
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValueOnce({ ...pendingMsg, status: 'FAILED' });

    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => 'Service Unavailable',
    }) as jest.Mock;

    const failRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Explain closures', clientMessageId: 'retry-key-1' });

    expect(failRes.status).toBe(502);
    expect(mockedPrisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-user-retry' },
      data: { status: 'FAILED' },
    });

    // Second attempt: retry with same clientMessageId
    jest.clearAllMocks();
    mockedPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockedPrisma) => unknown) =>
      fn(mockedPrisma)
    );
    mockedPrisma.conversation.findFirst.mockResolvedValue(conv);
    mockedPrisma.message.findFirst.mockResolvedValueOnce({ ...pendingMsg, status: 'FAILED' });
    mockedPrisma.message.updateMany.mockResolvedValueOnce({ count: 1 });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValueOnce({ ...pendingMsg, status: 'COMPLETED' });
    mockedPrisma.message.create.mockResolvedValueOnce({
      id: 'msg-assistant-retry',
      conversationId: CONV_ID,
      role: 'ASSISTANT',
      status: 'COMPLETED',
      content: 'A closure captures its lexical scope.',
      clientMessageId: null,
      createdAt: new Date(now.getTime() + 100),
    });
    mockedPrisma.conversation.update.mockResolvedValue(conv);

    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'A closure captures its lexical scope.' } }],
      }),
    }) as jest.Mock;

    const retryRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Explain closures', clientMessageId: 'retry-key-1' });

    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.userMessage.id).toBe('msg-user-retry');
    expect(retryRes.body.data.assistantMessage.content).toBe('A closure captures its lexical scope.');
    // Only assistant message was created on retry; no duplicate USER message
    expect(mockedPrisma.message.create).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: 'ASSISTANT' }),
      })
    );
  });

  it('10. blocks simultaneous duplicate request (PENDING -> 409) and replays COMPLETED request (200)', async () => {
    const now = new Date();
    const conv = {
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'Concurrency Test',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    };

    mockedPrisma.conversation.findFirst.mockResolvedValue(conv);
    mockedPrisma.message.findFirst.mockResolvedValueOnce({
      id: 'msg-pending',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'PENDING',
      content: 'Hello',
      clientMessageId: 'concurrent-key',
      createdAt: now,
    });
    global.fetch = jest.fn();

    const conflictRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Hello', clientMessageId: 'concurrent-key' });

    expect(conflictRes.status).toBe(409);
    expect(global.fetch).not.toHaveBeenCalled();

    // Replay when COMPLETED
    mockedPrisma.message.findFirst
      .mockResolvedValueOnce({
        id: 'msg-done',
        conversationId: CONV_ID,
        role: 'USER',
        status: 'COMPLETED',
        content: 'Hello',
        clientMessageId: 'done-key',
        createdAt: now,
      })
      .mockResolvedValueOnce({
        id: 'msg-reply',
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'Cached reply',
        clientMessageId: null,
        createdAt: now,
      });

    const replayRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Hello', clientMessageId: 'done-key' });

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.assistantMessage.content).toBe('Cached reply');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('11. rejects empty and oversized message inputs with 400', async () => {
    const emptyRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: '   ' });
    expect(emptyRes.status).toBe(400);

    const oversizedRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'a'.repeat(4001) });
    expect(oversizedRes.status).toBe(400);
  });

  it('12. ContextWindowManager enforces message and character budgets while preserving system prompt & latest message', () => {
    const manager = new ContextWindowManager({
      maxHistoryMessages: 3,
      maxHistoryChars: 50,
      maxSystemChars: 100,
      maxTotalChars: 200,
    });

    const output = manager.buildWindow({
      systemPrompt: 'System instructions',
      history: [
        { role: 'user', content: 'Oldest message 12345' },
        { role: 'assistant', content: 'Reply 12345' },
        { role: 'user', content: 'Recent Q' },
        { role: 'assistant', content: 'Recent A' },
      ],
      latestUserMessage: { role: 'user', content: 'Current question' },
    });

    expect(output.systemPrompt).toBe('System instructions');
    expect(output.messages[output.messages.length - 1]).toEqual({
      role: 'user',
      content: 'Current question',
    });
    expect(output.droppedMessageCount).toBeGreaterThan(0);
    expect(output.messages.length).toBeLessThanOrEqual(4);
  });

  it('13. delivers grounding instructions, Reference Date, Scope, and multi-intent context to AI provider', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'Backend Coaching',
      isTitleCustom: false,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findFirst
      .mockResolvedValueOnce({ id: OTHER_ROADMAP_ID }) // assertRoadmapOwnership for message override
      .mockResolvedValueOnce({
        id: OTHER_ROADMAP_ID,
        title: 'System Design',
        description: 'Distributed systems path',
        status: 'ACTIVE',
        dailyTargetMinutes: 45,
        targetDate: new Date('2026-12-25T00:00:00Z'),
        categories: [
          {
            name: 'Caching',
            skills: [
              { title: 'Redis Basics', status: 'COMPLETED', estimatedMinutes: 60 },
              { title: 'Cache Invalidation', status: 'IN_PROGRESS', estimatedMinutes: 90 },
            ],
          },
        ],
      });
    mockedPrisma.learningSession.aggregate
      .mockResolvedValueOnce({ _sum: { durationMinutes: 30 } })
      .mockResolvedValueOnce({ _sum: { durationMinutes: 120 }, _count: { _all: 3 } })
      .mockResolvedValueOnce({ _sum: { durationMinutes: 240 }, _count: { _all: 6 } });
    mockedPrisma.learningSession.findMany
      .mockResolvedValueOnce([{ startedAt: now }])
      .mockResolvedValueOnce([
        {
          startedAt: now,
          durationMinutes: 30,
          skill: { title: 'Cache Invalidation', category: { name: 'Caching' } },
        },
      ]);
    mockedPrisma.skill.groupBy.mockResolvedValue([
      { status: 'COMPLETED', _count: { _all: 1 } },
      { status: 'IN_PROGRESS', _count: { _all: 1 } },
    ]);
    mockedPrisma.goal.findMany.mockResolvedValue([
      {
        title: 'Finish Caching',
        type: 'ROADMAP_COMPLETION',
        targetValue: 2,
        currentValue: 1,
        deadline: new Date('2026-12-20T00:00:00Z'),
        roadmap: { title: 'System Design' },
      },
    ]);
    mockedPrisma.message.count.mockResolvedValue(0);
    mockedPrisma.message.create
      .mockResolvedValueOnce({
        id: 'user-msg-13',
        conversationId: CONV_ID,
        role: 'USER',
        status: 'PENDING',
        content: 'How is my roadmap progress and goal deadline?',
        createdAt: now,
      })
      .mockResolvedValueOnce({
        id: 'asst-msg-13',
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'You are at 50% in System Design with Cache Invalidation in progress.',
        createdAt: now,
      });
    mockedPrisma.conversation.update.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'How is my roadmap progress and goal deadline?',
      isTitleCustom: false,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({
      id: 'user-msg-13',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'COMPLETED',
      content: 'How is my roadmap progress and goal deadline?',
      createdAt: now,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: 'You are at 50% in System Design with Cache Invalidation in progress.',
            },
          },
        ],
      }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({
        content: 'How is my roadmap progress and goal deadline?',
        roadmapId: OTHER_ROADMAP_ID,
      });

    expect(res.status).toBe(201);
    const fetchCallBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    const systemPrompt = fetchCallBody.messages[0].content as string;

    expect(systemPrompt).toContain('strictly read-only');
    expect(systemPrompt).toContain('Reference Date:');
    expect(systemPrompt).toContain('Scope: Selected Roadmap');
    expect(systemPrompt).toContain('[Selected Roadmap: System Design]');
    expect(systemPrompt).toContain('Cache Invalidation (Caching)');
    expect(systemPrompt).toContain('Finish Caching [System Design]');
  });

  it('14. passes [Context Availability Note] to provider when one context source fails', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'General Study',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findMany.mockResolvedValue([]);
    mockedPrisma.learningSession.aggregate.mockResolvedValue({
      _sum: { durationMinutes: 0 },
      _count: { _all: 0 },
    });
    mockedPrisma.learningSession.findMany.mockResolvedValue([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([]);
    mockedPrisma.goal.findMany.mockRejectedValue(new Error('Goals table timeout'));
    mockedPrisma.message.count.mockResolvedValue(1);
    mockedPrisma.message.create
      .mockResolvedValueOnce({
        id: 'user-msg-14',
        conversationId: CONV_ID,
        role: 'USER',
        status: 'PENDING',
        content: 'What are my goals?',
        createdAt: now,
      })
      .mockResolvedValueOnce({
        id: 'asst-msg-14',
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'Your goals data is temporarily unavailable.',
        createdAt: now,
      });
    mockedPrisma.conversation.update.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'General Study',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({
      id: 'user-msg-14',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'COMPLETED',
      content: 'What are my goals?',
      createdAt: now,
    });

    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'Your goals data is temporarily unavailable.' } }],
      }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'What are my goals?' });

    consoleSpy.mockRestore();

    expect(res.status).toBe(201);
    const fetchCallBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    const systemPrompt = fetchCallBody.messages[0].content as string;
    expect(systemPrompt).toContain('temporarily unavailable (goals)');
  });

  it('15. delivers roadmap categories, focus skill details, workload math, and read-only rules without DB mutations', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    const futureTarget = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);

    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'Roadmap Planning',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findFirst
      .mockResolvedValueOnce({ id: ROADMAP_ID })
      .mockResolvedValueOnce({
        id: ROADMAP_ID,
        title: 'Backend Engineering',
        description: null,
        status: 'ACTIVE',
        dailyTargetMinutes: 30,
        targetDate: futureTarget,
        categories: [
          {
            name: 'Databases',
            skills: [
              {
                title: 'SQL Joins',
                status: 'COMPLETED',
                estimatedMinutes: 45,
                description: 'Inner and outer joins',
                resourceUrl: null,
              },
              {
                title: 'PostgreSQL Indexing',
                status: 'NOT_STARTED',
                estimatedMinutes: 100,
                description: 'B-Tree and composite indexes',
                resourceUrl: 'https://www.postgresql.org/docs/current/indexes.html',
              },
            ],
          },
        ],
      });
    mockedPrisma.learningSession.aggregate
      .mockResolvedValueOnce({ _sum: { durationMinutes: 0 } })
      .mockResolvedValueOnce({ _sum: { durationMinutes: 140 }, _count: { _all: 3 } })
      .mockResolvedValueOnce({ _sum: { durationMinutes: 300 }, _count: { _all: 6 } });
    mockedPrisma.learningSession.findMany
      .mockResolvedValueOnce([{ startedAt: now }])
      .mockResolvedValueOnce([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([
      { status: 'COMPLETED', _count: { _all: 1 } },
      { status: 'NOT_STARTED', _count: { _all: 1 } },
    ]);
    mockedPrisma.goal.findMany.mockResolvedValue([]);
    mockedPrisma.message.count.mockResolvedValue(1);
    mockedPrisma.message.create
      .mockResolvedValueOnce({
        id: 'user-msg-15',
        conversationId: CONV_ID,
        role: 'USER',
        status: 'PENDING',
        content: 'Is my schedule realistic and what resource do I have for PostgreSQL Indexing?',
        createdAt: now,
      })
      .mockResolvedValueOnce({
        id: 'asst-msg-15',
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        status: 'COMPLETED',
        content: 'Based on your recorded pace and estimates...',
        createdAt: now,
      });
    mockedPrisma.conversation.update.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'Roadmap Planning',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({
      id: 'user-msg-15',
      conversationId: CONV_ID,
      role: 'USER',
      status: 'COMPLETED',
      content: 'Is my schedule realistic and what resource do I have for PostgreSQL Indexing?',
      createdAt: now,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'Based on your recorded pace and estimates...' } }],
      }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({
        content: 'Is my schedule realistic and what resource do I have for PostgreSQL Indexing?',
        roadmapId: ROADMAP_ID,
      });

    expect(res.status).toBe(201);
    const fetchCallBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    const systemPrompt = fetchCallBody.messages[0].content as string;

    expect(systemPrompt).toContain('Categories (in order): 1. Databases (1/2)');
    expect(systemPrompt).toContain('[Focus Skill Details]');
    expect(systemPrompt).toContain('PostgreSQL Indexing (Databases, #2/2) | Status: NOT_STARTED | Est: 100 min');
    expect(systemPrompt).toContain('User-recorded resource URL (unverified): https://www.postgresql.org/docs/current/indexes.html');
    expect(systemPrompt).toContain('Recorded study pace: 20 min/day (7d avg) | 10 min/day (30d avg');
    expect(systemPrompt).toContain('Distinguish recorded study minutes (not skill-completion velocity)');
  });

  it('16. enforces strict two-user isolation across conversation endpoints and AI context retrieval', async () => {
    const USER_B = '55555555-5555-4555-8555-555555555555';
    const CONV_B_ID = '66666666-6666-4666-8666-666666666666';
    const now = new Date('2026-12-13T10:00:00Z');

    const convA = {
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'User A Secret Plan',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    const convB = {
      id: CONV_B_ID,
      userId: USER_B,
      roadmapId: null,
      title: 'User B Plan',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };

    mockedPrisma.conversation.findFirst.mockImplementation(async ({ where }: { where: { id: string; userId: string } }) => {
      if (where.id === CONV_ID && where.userId === USER_A) return convA;
      if (where.id === CONV_B_ID && where.userId === USER_B) return convB;
      return null;
    });
    mockedPrisma.roadmap.findMany.mockImplementation(async ({ where }: { where: { userId: string } }) => {
      if (where.userId === USER_A) {
        return [{ title: 'User A Private Roadmap', dailyTargetMinutes: 60, categories: [] }];
      }
      return [];
    });
    mockedPrisma.learningSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: 0 }, _count: { _all: 0 } });
    mockedPrisma.learningSession.findMany.mockResolvedValue([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([]);
    mockedPrisma.goal.findMany.mockImplementation(async ({ where }: { where: { userId: string } }) => {
      if (where.userId === USER_A) {
        return [{ title: 'User A Private Goal', type: 'COUNT', targetValue: 5, currentValue: 2, deadline: null, roadmap: null }];
      }
      return [];
    });

    // USER_B cannot read, rename, delete, or post to USER_A's conversation
    const readDenied = await request(app)
      .get(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_B)}`]);
    expect(readDenied.status).toBe(404);

    const renameDenied = await request(app)
      .patch(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_B)}`])
      .send({ title: 'Hijacked' });
    expect(renameDenied.status).toBe(404);
    expect(mockedPrisma.conversation.update).not.toHaveBeenCalled();

    const deleteDenied = await request(app)
      .delete(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_B)}`]);
    expect(deleteDenied.status).toBe(404);
    expect(mockedPrisma.conversation.delete).not.toHaveBeenCalled();

    global.fetch = jest.fn();
    const postDenied = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_B)}`])
      .send({ content: 'Show me this conversation' });
    expect(postDenied.status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();

    // USER_B posting to USER_B's own conversation never leaks USER_A's roadmaps or goals
    mockedPrisma.message.count.mockResolvedValue(1);
    mockedPrisma.message.create
      .mockResolvedValueOnce({ id: 'ub-u1', conversationId: CONV_B_ID, role: 'USER', status: 'PENDING', content: 'Show my roadmaps and goals', createdAt: now })
      .mockResolvedValueOnce({ id: 'ub-a1', conversationId: CONV_B_ID, role: 'ASSISTANT', status: 'COMPLETED', content: 'No roadmaps or goals found.', createdAt: now });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({ id: 'ub-u1', conversationId: CONV_B_ID, role: 'USER', status: 'COMPLETED', content: 'Show my roadmaps and goals', createdAt: now });
    mockedPrisma.conversation.update.mockResolvedValue(convB);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'No roadmaps or goals found.' } }] }),
    }) as jest.Mock;

    const userBRes = await request(app)
      .post(`/api/ai/conversations/${CONV_B_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_B)}`])
      .send({ content: 'Show my roadmaps and goals' });
    expect(userBRes.status).toBe(201);
    const userBBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    const userBSystem = userBBody.messages[0].content as string;
    expect(userBSystem).not.toContain('User A Private Roadmap');
    expect(userBSystem).not.toContain('User A Private Goal');

    // USER_A retains normal access
    const userARead = await request(app)
      .get(`/api/ai/conversations/${CONV_ID}`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`]);
    expect(userARead.status).toBe(200);
    expect(userARead.body.data.title).toBe('User A Secret Plan');
  });

  it('17. explicit roadmapId: null overrides conversation roadmap to General Study without mutating conversation', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'Scoped Conv',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findMany.mockResolvedValue([
      { title: 'General Roadmap A', dailyTargetMinutes: 30, categories: [] },
    ]);
    mockedPrisma.learningSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: 0 }, _count: { _all: 0 } });
    mockedPrisma.learningSession.findMany.mockResolvedValue([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([]);
    mockedPrisma.goal.findMany.mockResolvedValue([]);
    mockedPrisma.message.count.mockResolvedValue(1);
    mockedPrisma.message.create
      .mockResolvedValueOnce({ id: 'u17', conversationId: CONV_ID, role: 'USER', status: 'PENDING', content: 'Overview of all my roadmaps', createdAt: now })
      .mockResolvedValueOnce({ id: 'a17', conversationId: CONV_ID, role: 'ASSISTANT', status: 'COMPLETED', content: 'Here is your overview.', createdAt: now });
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.update.mockResolvedValue({ id: 'u17', conversationId: CONV_ID, role: 'USER', status: 'COMPLETED', content: 'Overview of all my roadmaps', createdAt: now });
    mockedPrisma.conversation.update.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: ROADMAP_ID,
      title: 'Scoped Conv',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Here is your overview.' } }] }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Overview of all my roadmaps', roadmapId: null });

    expect(res.status).toBe(201);
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    expect(body.messages[0].content).toContain('Scope: General Study (All Active Roadmaps)');
    expect(body.messages[0].content).toContain('General Roadmap A');
    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ roadmap: expect.anything(), roadmapId: null }),
      })
    );
  });

  it('18. passes chronological COMPLETED prior messages to provider without PENDING/FAILED or duplicate current message', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'History Order',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findMany.mockResolvedValue([]);
    mockedPrisma.learningSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: 0 }, _count: { _all: 0 } });
    mockedPrisma.learningSession.findMany.mockResolvedValue([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([]);
    mockedPrisma.goal.findMany.mockResolvedValue([]);
    mockedPrisma.message.count.mockResolvedValue(2);
    mockedPrisma.message.create
      .mockResolvedValueOnce({ id: 'u-curr', conversationId: CONV_ID, role: 'USER', status: 'PENDING', content: 'Current question', createdAt: now })
      .mockResolvedValueOnce({ id: 'a-curr', conversationId: CONV_ID, role: 'ASSISTANT', status: 'COMPLETED', content: 'Current answer', createdAt: now });
    mockedPrisma.message.findMany.mockResolvedValue([
      { role: 'USER', content: 'First question' },
      { role: 'ASSISTANT', content: 'First answer' },
    ]);
    mockedPrisma.message.update.mockResolvedValue({ id: 'u-curr', conversationId: CONV_ID, role: 'USER', status: 'COMPLETED', content: 'Current question', createdAt: now });
    mockedPrisma.conversation.update.mockResolvedValue({ id: CONV_ID, userId: USER_A, roadmapId: null, title: 'History Order', isTitleCustom: true, createdAt: now, updatedAt: now });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Current answer' } }] }),
    }) as jest.Mock;

    const res = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Current question' });

    expect(res.status).toBe(201);
    expect(mockedPrisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          conversationId: CONV_ID,
          id: { not: 'u-curr' },
          status: 'COMPLETED',
        }),
        orderBy: { createdAt: 'asc' },
      })
    );

    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string);
    expect(body.messages.slice(1)).toEqual([
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'First answer' },
      { role: 'user', content: 'Current question' },
    ]);
  });

  it('19. enforces rate limiting (429) on POST /api/ai/conversations/:id/messages without calling provider', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    mockedPrisma.conversation.findFirst.mockResolvedValue({
      id: CONV_ID,
      userId: USER_A,
      roadmapId: null,
      title: 'Rate Limit',
      isTitleCustom: true,
      createdAt: now,
      updatedAt: now,
    });
    mockedPrisma.roadmap.findMany.mockResolvedValue([]);
    mockedPrisma.learningSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: 0 }, _count: { _all: 0 } });
    mockedPrisma.learningSession.findMany.mockResolvedValue([]);
    mockedPrisma.skill.groupBy.mockResolvedValue([]);
    mockedPrisma.goal.findMany.mockResolvedValue([]);
    mockedPrisma.message.count.mockResolvedValue(1);
    mockedPrisma.message.findMany.mockResolvedValue([]);
    mockedPrisma.message.create.mockImplementation(async ({ data }: { data: { role: string; content: string } }) => ({
      id: `msg-${Math.random()}`,
      conversationId: CONV_ID,
      role: data.role,
      status: 'COMPLETED',
      content: data.content,
      createdAt: now,
    }));
    mockedPrisma.message.update.mockResolvedValue({ id: 'u', status: 'COMPLETED' });
    mockedPrisma.conversation.update.mockResolvedValue({ id: CONV_ID, userId: USER_A, roadmapId: null, title: 'Rate Limit', isTitleCustom: true, createdAt: now, updatedAt: now });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
    }) as jest.Mock;

    for (let i = 0; i < 20; i++) {
      const okRes = await request(app)
        .post(`/api/ai/conversations/${CONV_ID}/messages`)
        .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
        .send({ content: `Ping ${i}` });
      expect(okRes.status).toBe(201);
    }

    const callsBeforeLimit = (global.fetch as jest.Mock).mock.calls.length;
    const limitedRes = await request(app)
      .post(`/api/ai/conversations/${CONV_ID}/messages`)
      .set('Cookie', [`token=${makeAuthToken(USER_A)}`])
      .send({ content: 'Ping 21' });

    expect(limitedRes.status).toBe(429);
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(callsBeforeLimit);
  });
});
