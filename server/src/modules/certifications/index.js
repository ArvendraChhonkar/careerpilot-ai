import { createOwnedResourceRepository } from '../shared/owned-resource.repository.js';
import { createCollectionController } from '../shared/collection.controller.js';
import { createCollectionRouter } from '../shared/collection.routes.js';
import {
  assertCertificationDates,
  createCertificationSchema,
  updateCertificationSchema,
} from './certifications.validation.js';

const certificationSelect = Object.freeze({
  id: true,
  name: true,
  issuingOrganization: true,
  issueDate: true,
  expiryDate: true,
  credentialId: true,
  credentialUrl: true,
  createdAt: true,
  updatedAt: true,
});

export function createCertificationsModule({ prisma }) {
  const repository = createOwnedResourceRepository({
    prisma,
    model: 'certification',
    select: certificationSelect,
    orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
    validateWrite: assertCertificationDates,
  });
  const controller = createCollectionController({ repository });

  return Object.freeze({
    repository,
    router: (deps) => createCollectionRouter({
      ...deps,
      controller,
      createSchema: createCertificationSchema,
      updateSchema: updateCertificationSchema,
    }),
  });
}
