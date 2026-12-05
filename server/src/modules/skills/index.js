import { createOwnedResourceRepository } from '../shared/owned-resource.repository.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createCollectionRouter } from '../shared/collection.routes.js';
import { createSkillSchema, updateSkillSchema } from './skills.validation.js';

const skillSelect = Object.freeze({
  id: true,
  name: true,
  category: true,
  level: true,
  yearsOfExperience: true,
  description: true,
  isVerified: true,
  createdAt: true,
  updatedAt: true,
});

// The service layer supplies both the display name and its lowercased key; the
// @@unique([userId, nameNormalized]) constraint is the duplicate guard.
const duplicateSkill = {
  uniqueErrorCode: 'SKILL_ALREADY_EXISTS',
  uniqueErrorMessage: 'You already have a skill with that name.',
};

export function createSkillsModule({ prisma, normalizeName, nameKey }) {
  const withKey = (input) => ({
    ...input,
    ...(input.name ? { name: normalizeName(input.name), nameNormalized: nameKey(input.name) } : {}),
  });

  const repository = createOwnedResourceRepository({
    prisma,
    model: 'skill',
    select: skillSelect,
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
    beforeCreate: withKey,
    beforeUpdate: withKey,
    ...duplicateSkill,
  });
  const controller = createCollectionController({ repository });

  return Object.freeze({
    repository,
    router: (deps) => createCollectionRouter({
      ...deps,
      controller,
      createSchema: createSkillSchema,
      updateSchema: updateSkillSchema,
    }),
  });
}
