import { NextFunction, Request, Response } from 'express';
import {
  conversationIdParamSchema,
  createConversationSchema,
  sendMessageSchema,
  updateConversationSchema,
} from './ai.validator';
import { conversationService } from './services/conversation.service';

function getAuthenticatedUserId(req: Request): string {
  return (req as unknown as { user: { id: string } }).user.id;
}

export const createConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const input = createConversationSchema.parse(req.body ?? {});
    const conversation = await conversationService.createConversation(userId, input);

    res.status(201).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
};

export const listConversations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const conversations = await conversationService.listConversations(userId);

    res.status(200).json({
      success: true,
      data: conversations,
    });
  } catch (error) {
    next(error);
  }
};

export const getConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const { id } = conversationIdParamSchema.parse(req.params);
    const conversation = await conversationService.getConversationById(userId, id);

    res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
};

export const updateConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const { id } = conversationIdParamSchema.parse(req.params);
    const input = updateConversationSchema.parse(req.body);
    const conversation = await conversationService.updateConversation(userId, id, input);

    res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const { id } = conversationIdParamSchema.parse(req.params);
    await conversationService.deleteConversation(userId, id);

    res.status(200).json({
      success: true,
      message: 'Conversation deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const sendConversationMessage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const { id } = conversationIdParamSchema.parse(req.params);
    const input = sendMessageSchema.parse(req.body);
    const result = await conversationService.sendMessage(userId, id, input);

    res.status(result.idempotentReplay ? 200 : 201).json({
      success: true,
      data: {
        userMessage: result.userMessage,
        assistantMessage: result.assistantMessage,
        conversation: result.conversation,
      },
    });
  } catch (error) {
    next(error);
  }
};
