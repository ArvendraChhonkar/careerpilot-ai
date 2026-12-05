import { createOwnedResourceRepository } from '../shared/owned-resource.repository.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createCollectionRouter } from '../shared/collection.routes.js';
import { assertExperienceDates, createExperienceSchema, updateExperienceSchema } from './experience.validation.js';

const experienceSelect = Object.freeze({
  id: true,
  organization: true,
  position: true,
  type: true,
  location: true,
  startDate: true,
  endDate: true,
  isCurrent: true,
  description: true,
  responsibilities: true,
  achievements: true,
  technologies: true,
  createdAt: true,
  updatedAt: true,
});

export function createExperienceModule({ prisma }) {
  const repository = createOwnedResourceRepository({
    prisma,
    model: 'experience',
    select: experienceSelect,
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    validateWrite: assertExperienceDates,
  });
  const controller = createCollectionController({ repository });

  return Object.freeze({
    repository,
    router: (deps) => createCollectionRouter({
      ...deps,
      controller,
      createSchema: createExperienceSchema,
      updateSchema: updateExperienceSchema,
    }),
  });
}
