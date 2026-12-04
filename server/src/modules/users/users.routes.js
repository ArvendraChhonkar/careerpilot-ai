import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { toSafeUser } from '../../utils/safe-user.js';

export function createUsersRouter({ authenticate }) {
  const router = Router();

  // The identity comes from the bearer token only. No route parameter selects
  // a user, so one account cannot address another's record.
  router.get('/me', authenticate, asyncHandler(async (req, res) => {
    res.status(200).json({ success: true, data: toSafeUser(req.user) });
  }));

  return router;
}
