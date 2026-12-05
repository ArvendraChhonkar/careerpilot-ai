import { createOwnedResourceRepository } from '../shared/owned-resource.repository.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createCollectionRouter } from '../shared/collection.routes.js';
import { assertEducationDates, createEducationSchema, updateEducationSchema } from './education.validation.js';

const educationSelect = Object.freeze({
  id: true,
  institution: true,
  degree: true,
  fieldOfStudy: true,
  specialization: true,
  startDate: true,
  endDate: true,
  isCurrent: true,
  gradeType: true,
  gradeValue: true,
  description: true,
  createdAt: true,
  updatedAt: true,
});

export function createEducationModule({ prisma }) {
  const repository = createOwnedResourceRepository({
    prisma,
    model: 'education',
    select: educationSelect,
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    validateWrite: assertEducationDates,
  });
  const controller = createCollectionController({ repository });

  return Object.freeze({
    repository,
    router: (deps) => createCollectionRouter({
      ...deps,
      controller,
      createSchema: createEducationSchema,
      updateSchema: updateEducationSchema,
    }),
  });
}
