import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { HttpError } from '../../utils/http-errors.js';
import { createPreferencesRepository } from './preferences.repository.js';
import { assertPreferenceCompensation, preferencesSchema } from './preferences.validation.js';

export function createPreferencesModule({ prisma }) {
  const repository = createPreferencesRepository({ prisma });

  const controller = Object.freeze({
    get: async (req, res) => {
      res.status(200).json({ success: true, data: await repository.findByUserId(req.user.id) });
    },
    save: async (req, res) => {
      const current = await repository.findByUserId(req.user.id);
      const merged = { ...(current ?? {}), ...req.body };
      const issue = assertPreferenceCompensation(merged);
      if (issue) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', { details: [issue] });

      const data = Object.fromEntries(Object.entries(req.body).filter(([, value]) => value !== undefined));
      res.status(200).json({ success: true, data: await repository.upsert(req.user.id, data) });
    },
  });

  const router = (deps) => {
    const instance = Router();
    instance.use(deps.authenticate);
    instance.get('/', asyncHandler(controller.get));
    instance.put('/', validate(preferencesSchema), asyncHandler(controller.save));
    return instance;
  };

  return Object.freeze({ repository, router });
}
