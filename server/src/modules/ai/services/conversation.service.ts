import { Prisma } from '@prisma/client';
import prisma from '../../../lib/prisma';
import { AppError } from '../../../utils/errors';
import { ChatMessageInput } from '../ai.types';
import {
  buildAssistantSystemPrompt,
  calculateAvailableContextBudget,
} from '../prompts/assistant.prompt';
import { createAIProvider } from '../providers/provider.factory';
import { LearningContextBuilder } from './context-builder';
import {
  ContextWindowManager,
  getContextWindowConfigFromEnv,
} from './context-window';

const AUTO_TITLE_MAX_LENGTH = 60;

export function generateConversationTitle(firstMessage: string): string {
  const collapsed = firstMessage.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return 'New Conversation';
  }
  if (collapsed.length <= AUTO_TITLE_MAX_LENGTH) {
    return collapsed;
  }

  const slice = collapsed.slice(0, AUTO_TITLE_MAX_LENGTH - 3);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmedAtWord = lastSpace > 20 ? slice.slice(0, lastSpace) : slice;
  return `${trimmedAtWord.trim()}...`;
}

async function assertRoadmapOwnership(userId: string, roadmapId: string): Promise<void> {
  const roadmap = await prisma.roadmap.findFirst({
    where: { id: roadmapId, userId },
    select: { id: true },
  });

  if (!roadmap) {
    throw new AppError('Roadmap not found', 404);
  }
}

export interface CreateConversationInput {
  title?: string;
  roadmapId?: string | null;
}

export interface UpdateConversationInput {
  title?: string;
  roadmapId?: string | null;
}

export interface SendMessageInput {
  content: string;
  clientMessageId?: string;
  roadmapId?: string | null;
}

export class ConversationService {
  private readonly contextBuilder: LearningContextBuilder;
  private readonly contextWindowManager: ContextWindowManager;

  constructor(
    contextBuilder = new LearningContextBuilder(),
    contextWindowManager = new ContextWindowManager()
  ) {
    this.contextBuilder = contextBuilder;
    this.contextWindowManager = contextWindowManager;
  }

  async createConversation(userId: string, input: CreateConversationInput) {
    if (input.roadmapId) {
      await assertRoadmapOwnership(userId, input.roadmapId);
    }

    const hasCustomTitle = Boolean(input.title && input.title.trim().length > 0);

    return prisma.conversation.create({
      data: {
        userId,
        title: hasCustomTitle ? input.title!.trim() : 'New Conversation',
        isTitleCustom: hasCustomTitle,
        roadmapId: input.roadmapId ?? null,
      },
      include: {
        _count: { select: { messages: true } },
      },
    });
  }

  async listConversations(userId: string) {
    return prisma.conversation.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        userId: true,
        roadmapId: true,
        title: true,
        isTitleCustom: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: { messages: true },
        },
      },
    });
  }

  async getConversationById(userId: string, conversationId: string) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!conversation) {
      throw new AppError('Conversation not found', 404);
    }

    return conversation;
  }

  async updateConversation(
    userId: string,
    conversationId: string,
    input: UpdateConversationInput
  ) {
    const existing = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });

    if (!existing) {
      throw new AppError('Conversation not found', 404);
    }

    if (input.roadmapId) {
      await assertRoadmapOwnership(userId, input.roadmapId);
    }

    const data: Prisma.ConversationUpdateInput = {};
    if (input.title !== undefined) {
      data.title = input.title.trim();
      data.isTitleCustom = true;
    }
    if (input.roadmapId !== undefined) {
      data.roadmap = input.roadmapId
        ? { connect: { id: input.roadmapId } }
        : { disconnect: true };
    }

    return prisma.conversation.update({
      where: { id: conversationId },
      data,
      include: {
        _count: { select: { messages: true } },
      },
    });
  }

  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const existing = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });

    if (!existing) {
      throw new AppError('Conversation not found', 404);
    }

    await prisma.conversation.delete({
      where: { id: conversationId },
    });
  }

  async sendMessage(userId: string, conversationId: string, input: SendMessageInput) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
    });

    if (!conversation) {
      throw new AppError('Conversation not found', 404);
    }

    // Validate message-level roadmapId ownership before persisting or invoking AI
    if (input.roadmapId) {
      await assertRoadmapOwnership(userId, input.roadmapId);
    }

    const effectiveRoadmapId =
      input.roadmapId !== undefined ? input.roadmapId : conversation.roadmapId;

    // 1. Concurrency-safe user message claim / idempotency check
    const claim = await this.claimOrCreateUserMessage(
      conversation,
      input.content,
      input.clientMessageId
    );

    if (claim.type === 'REPLAY') {
      return {
        userMessage: claim.userMessage,
        assistantMessage: claim.assistantMessage,
        conversation: claim.conversation,
        idempotentReplay: true,
      };
    }

    const { userMessage, updatedConversation } = claim;

    // 2. Build bounded conversation window + modular user-scoped learning context
    const priorMessages = await prisma.message.findMany({
      where: {
        conversationId,
        id: { not: userMessage.id },
        status: 'COMPLETED',
        createdAt: { lte: userMessage.createdAt },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        role: true,
        content: true,
      },
    });

    const history: ChatMessageInput[] = priorMessages.map((m) => ({
      role: m.role === 'ASSISTANT' ? 'assistant' : 'user',
      content: m.content,
    }));

    const { maxSystemChars } = getContextWindowConfigFromEnv();
    const availableContextBudget = calculateAvailableContextBudget(maxSystemChars);

    const learningContext = await this.contextBuilder.buildContext({
      userId,
      roadmapId: effectiveRoadmapId,
      query: userMessage.content,
      maxContextChars: availableContextBudget,
    });

    const systemPrompt = buildAssistantSystemPrompt({
      learningContextText: learningContext.contextText,
    });

    const window = this.contextWindowManager.buildWindow({
      systemPrompt,
      history,
      latestUserMessage: {
        role: 'user',
        content: userMessage.content,
      },
    });

    // 3. Call AI provider; preserve user message as FAILED if provider errors
    let assistantText: string;
    try {
      const provider = createAIProvider();
      assistantText = await provider.generateChatResponse({
        systemPrompt: window.systemPrompt,
        messages: window.messages,
      });
    } catch (error) {
      await prisma.message.update({
        where: { id: userMessage.id },
        data: { status: 'FAILED' },
      });
      throw error;
    }

    // 4. Atomically finalize user message + persist assistant reply + touch conversation
    const result = await prisma.$transaction(async (tx) => {
      const finalizedUserMessage = await tx.message.update({
        where: { id: userMessage.id },
        data: { status: 'COMPLETED' },
      });

      const assistantMessage = await tx.message.create({
        data: {
          conversationId,
          role: 'ASSISTANT',
          status: 'COMPLETED',
          content: assistantText,
        },
      });

      const touchedConversation = await tx.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
        select: {
          id: true,
          userId: true,
          roadmapId: true,
          title: true,
          isTitleCustom: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      return {
        userMessage: finalizedUserMessage,
        assistantMessage,
        conversation: touchedConversation,
        idempotentReplay: false,
      };
    });

    return result;
  }

  private async claimOrCreateUserMessage(
    conversation: {
      id: string;
      userId: string;
      roadmapId: string | null;
      title: string;
      isTitleCustom: boolean;
      createdAt: Date;
      updatedAt: Date;
    },
    content: string,
    clientMessageId?: string
  ) {
    return prisma.$transaction(async (tx) => {
      if (clientMessageId) {
        const existing = await tx.message.findFirst({
          where: {
            conversationId: conversation.id,
            clientMessageId,
          },
        });

        if (existing) {
          return this.handleExistingIdempotentMessage(tx, conversation, existing);
        }
      }

      const existingMessageCount = await tx.message.count({
        where: { conversationId: conversation.id },
      });

      let createdUserMessage;
      try {
        createdUserMessage = await tx.message.create({
          data: {
            conversationId: conversation.id,
            role: 'USER',
            status: 'PENDING',
            content,
            clientMessageId: clientMessageId ?? null,
          },
        });
      } catch (err) {
        if (
          clientMessageId &&
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const raced = await tx.message.findFirst({
            where: {
              conversationId: conversation.id,
              clientMessageId,
            },
          });
          if (raced) {
            return this.handleExistingIdempotentMessage(tx, conversation, raced);
          }
        }
        throw err;
      }

      let updatedConversation = conversation;
      if (!conversation.isTitleCustom && existingMessageCount === 0) {
        updatedConversation = await tx.conversation.update({
          where: { id: conversation.id },
          data: {
            title: generateConversationTitle(content),
          },
        });
      }

      return {
        type: 'PROCEED' as const,
        userMessage: createdUserMessage,
        updatedConversation,
      };
    });
  }

  private async handleExistingIdempotentMessage(
    tx: Prisma.TransactionClient,
    conversation: {
      id: string;
      userId: string;
      roadmapId: string | null;
      title: string;
      isTitleCustom: boolean;
      createdAt: Date;
      updatedAt: Date;
    },
    existing: {
      id: string;
      conversationId: string;
      role: 'USER' | 'ASSISTANT';
      status: 'PENDING' | 'COMPLETED' | 'FAILED';
      content: string;
      clientMessageId: string | null;
      createdAt: Date;
    }
  ) {
    if (existing.status === 'PENDING') {
      throw new AppError('This message is already being processed. Please wait.', 409);
    }

    if (existing.status === 'COMPLETED') {
      const assistantMessage = await tx.message.findFirst({
        where: {
          conversationId: conversation.id,
          role: 'ASSISTANT',
          createdAt: { gte: existing.createdAt },
        },
        orderBy: { createdAt: 'asc' },
      });

      if (assistantMessage) {
        return {
          type: 'REPLAY' as const,
          userMessage: existing,
          assistantMessage,
          conversation,
        };
      }
    }

    // Existing message is FAILED (or COMPLETED without assistant reply): atomically claim it
    const claimed = await tx.message.updateMany({
      where: {
        id: existing.id,
        status: existing.status,
      },
      data: {
        status: 'PENDING',
      },
    });

    if (claimed.count === 0) {
      throw new AppError('This message is already being processed. Please wait.', 409);
    }

    return {
      type: 'PROCEED' as const,
      userMessage: { ...existing, status: 'PENDING' as const },
      updatedConversation: conversation,
    };
  }
}

export const conversationService = new ConversationService();
