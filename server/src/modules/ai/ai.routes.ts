import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import { generateRoadmap, improveRoadmap } from './ai.controller';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  sendConversationMessage,
  updateConversation,
} from './conversation.controller';

const router = Router();

export const aiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: Number(process.env.AI_RATE_LIMIT_MAX) || 20,
});

router.use(requireAuth);

// Phase 1: AI Roadmap Generator
router.post('/roadmaps/generate', aiRateLimiter, generateRoadmap);
router.post('/roadmaps/improve', aiRateLimiter, improveRoadmap);

// Phase 2: Persistent AI Learning Assistant
router.post('/conversations', createConversation);
router.get('/conversations', listConversations);
router.get('/conversations/:id', getConversation);
router.patch('/conversations/:id', updateConversation);
router.delete('/conversations/:id', deleteConversation);
router.post('/conversations/:id/messages', aiRateLimiter, sendConversationMessage);

export default router;
