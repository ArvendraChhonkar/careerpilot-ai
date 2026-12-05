import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { validate } from '../../middleware/validate.js';

import { createGitHubRepositoryRepository } from './github.repository.js';
import { createGitHubService } from './github.service.js';
import {
  confirmRepositorySchema,
  githubUsernameQuerySchema,
  importRepositorySchema,
} from './github.validation.js';

// Query validation goes through the shared `validate` middleware so a bad query
// string produces the project's 400 envelope rather than an unhandled ZodError.
export function createGitHubModule({ prisma, client, rateLimiter }) {
  const repository = createGitHubRepositoryRepository({ prisma });
  const service = createGitHubService({ repository, client });

  const controller = Object.freeze({
    browse: async (req, res) => {
      const { username } = req.validatedQuery;
      res.status(200).json({ success: true, data: await service.browse(username) });
    },
    importRepository: async (req, res) => {
      res.status(201).json({ success: true, data: await service.import(req.user.id, req.body) });
    },
    list: async (req, res) => {
      res.status(200).json({ success: true, data: await service.listImported(req.user.id) });
    },
    get: async (req, res) => {
      res.status(200).json({ success: true, data: await service.getImported(req.user.id, req.params.id) });
    },
    confirm: async (req, res) => {
      res.status(200).json({ success: true, data: await service.confirm(req.user.id, req.params.id, req.body) });
    },
    remove: async (req, res) => {
      await service.remove(req.user.id, req.params.id);
      res.status(204).end();
    },
  });

  const router = (deps) => {
    const instance = Router();
    instance.use(deps.authenticate);
    const limit = rateLimiter ?? deps.githubLimiter ?? ((_req, _res, next) => next());

    // Browsing and importing both call the GitHub API, so both are rate-limited.
    instance.get('/repos', limit, validate(githubUsernameQuerySchema, 'query'), asyncHandler(controller.browse));
    instance.post('/import', limit, validate(importRepositorySchema), asyncHandler(controller.importRepository));

    instance.get('/imported', asyncHandler(controller.list));
    instance.get('/imported/:id', asyncHandler(controller.get));
    instance.patch('/imported/:id', validate(confirmRepositorySchema), asyncHandler(controller.confirm));
    instance.delete('/imported/:id', asyncHandler(controller.remove));
    return instance;
  };

  return Object.freeze({ repository, service, router });
}
