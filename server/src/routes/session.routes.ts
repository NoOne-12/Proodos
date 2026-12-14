import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  createSession,
  deleteSession,
  getSessions,
  updateSession,
} from '../controllers/session.controller';

const router = Router();

router.use(requireAuth);

router.post('/', createSession);
router.get('/', getSessions);
router.patch('/:id', updateSession);
router.delete('/:id', deleteSession);

export default router;
