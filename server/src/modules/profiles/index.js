import { createProfilesRepository } from './profiles.repository.js';
import { createProfilesService } from './profiles.service.js';
import { createProfilesController } from './profiles.controller.js';
import { createProfilesRouter } from './profiles.routes.js';

export function createProfilesModule({ prisma, knowledgeSnapshot }) {
  const repository = createProfilesRepository({ prisma });
  const service = createProfilesService({ repository, knowledgeSnapshot });
  const controller = createProfilesController({ service });

  return Object.freeze({
    router: (deps) => createProfilesRouter({ ...deps, controller }),
  });
}
