import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';
import { HttpError } from '../../utils/http-errors.js';
import { createProjectsRepository } from './projects.repository.js';
import {
  assertProjectDates,
  createProjectSchema,
  projectQuerySchema,
  updateProjectSchema,
} from './projects.validation.js';

export function createProjectsModule({ prisma }) {
  const repository = createProjectsRepository({ prisma });

  // Cross-field check runs against the merged row so a PATCH carrying only
  // endDate is still compared with the stored startDate.
  async function checkDates(userId, id, changes) {
    const current = id ? await repository.findById(userId, id) : {};
    const issue = assertProjectDates({ ...current, ...changes });
    if (issue) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', { details: [issue] });
  }

  const controller = Object.freeze({
    list: async (req, res) => {
      // The validated query holds coerced numbers and allow-listed filters only.
      const { page, pageSize, ...filters } = req.validatedQuery;
      const data = await repository.list(req.user.id, { page, pageSize, ...filters });
      res.status(200).json({ success: true, ...data });
    },
    get: async (req, res) => {
      res.status(200).json({ success: true, data: await repository.findById(req.user.id, req.params.id) });
    },
    create: async (req, res) => {
      await checkDates(req.user.id, null, req.body);
      res.status(201).json({ success: true, data: await repository.create(req.user.id, req.body) });
    },
    update: async (req, res) => {
      await checkDates(req.user.id, req.params.id, req.body);
      res.status(200).json({ success: true, data: await repository.update(req.user.id, req.params.id, req.body) });
    },
    remove: async (req, res) => {
      await repository.remove(req.user.id, req.params.id);
      res.status(204).end();
    },
  });

  const router = (deps) => {
    const instance = Router();
    instance.use(deps.authenticate);
    instance.get('/', validate(projectQuerySchema, 'query'), asyncHandler(controller.list));
    instance.post('/', validate(createProjectSchema), asyncHandler(controller.create));
    instance.get('/:id', asyncHandler(controller.get));
    instance.patch('/:id', validate(updateProjectSchema), asyncHandler(controller.update));
    instance.delete('/:id', asyncHandler(controller.remove));
    return instance;
  };

  return Object.freeze({ repository, router });
}
