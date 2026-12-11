import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import { generateRoadmap, improveRoadmap } from './ai.controller';

const router = Router();

export const aiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: Number(process.env.AI_RATE_LIMIT_MAX) || 20,
});

router.use(requireAuth);
router.use(aiRateLimiter);

router.post('/roadmaps/generate', generateRoadmap);
router.post('/roadmaps/improve', improveRoadmap);

export default router;
