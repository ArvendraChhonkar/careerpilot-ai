import { createOwnedResourceRepository } from '../shared/owned-resource.repository.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createCollectionRouter } from '../shared/collection.routes.js';
import { createAchievementSchema, updateAchievementSchema } from './achievements.validation.js';

const achievementSelect = Object.freeze({
  id: true,
  title: true,
  description: true,
  issuingOrganization: true,
  achievedOn: true,
  url: true,
  createdAt: true,
  updatedAt: true,
});

export function createAchievementsModule({ prisma }) {
  const repository = createOwnedResourceRepository({
    prisma,
    model: 'achievement',
    select: achievementSelect,
    orderBy: [{ achievedOn: 'desc' }, { createdAt: 'desc' }],
  });
  const controller = createCollectionController({ repository });

  return Object.freeze({
    repository,
    router: (deps) => createCollectionRouter({
      ...deps,
      controller,
      createSchema: createAchievementSchema,
      updateSchema: updateAchievementSchema,
    }),
  });
}
