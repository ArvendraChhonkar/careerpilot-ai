import { HttpError } from '../../utils/http-errors.js';
import { pageMeta } from '../shared/ownership.js';

// `userId` is deliberately absent: ownership is implied by the bearer token and
// never needs to be echoed to the client.
const projectSelect = Object.freeze({
  id: true,
  name: true,
  shortDescription: true,
  detailedDescription: true,
  problemStatement: true,
  technicalApproach: true,
  repositoryUrl: true,
  demoUrl: true,
  startDate: true,
  endDate: true,
  role: true,
  measurableResults: true,
  status: true,
  visibility: true,
  createdAt: true,
  updatedAt: true,
  technologies: { select: { name: true, category: true }, orderBy: { name: 'asc' } },
  achievements: { select: { title: true, description: true }, orderBy: { createdAt: 'asc' } },
  contributions: { select: { description: true }, orderBy: { createdAt: 'asc' } },
});

function notFound() {
  return new HttpError(404, 'NOT_FOUND', 'Project not found.');
}

// Nested collections are replaced wholesale on update. Building them inside the
// transaction means a failed update never leaves orphaned child rows.
function nestedWrites({ technologies, achievements, contributions }) {
  const data = {};
  if (technologies) data.technologies = { create: technologies };
  if (achievements) data.achievements = { create: achievements };
  if (contributions) data.contributions = { create: contributions };
  return data;
}

function nestedReplacements({ technologies, achievements, contributions }) {
  const data = {};
  if (technologies) data.technologies = { deleteMany: {}, create: technologies };
  if (achievements) data.achievements = { deleteMany: {}, create: achievements };
  if (contributions) data.contributions = { deleteMany: {}, create: contributions };
  return data;
}

export function createProjectsRepository({ prisma }) {
  return Object.freeze({
    async list(userId, { page, pageSize, status, visibility, search }) {
      const where = { userId };
      if (status) where.status = status;
      if (visibility) where.visibility = visibility;
      // The search term is bound as a parameter by Prisma, never concatenated.
      if (search) where.name = { contains: search, mode: 'insensitive' };

      const [total, items] = await prisma.$transaction([
        prisma.project.count({ where }),
        prisma.project.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: projectSelect,
        }),
      ]);

      return { items, pagination: pageMeta({ page, pageSize, total }) };
    },

    async findById(userId, id) {
      const project = await prisma.project.findFirst({ where: { id, userId }, select: projectSelect });
      if (!project) throw notFound();
      return project;
    },

    async create(userId, input) {
      const { technologies, achievements, contributions, ...rest } = input;
      return prisma.project.create({
        data: {
          ...rest,
          userId,
          ...nestedWrites({ technologies, achievements, contributions }),
        },
        select: projectSelect,
      });
    },

    async update(userId, id, input) {
      const owned = await prisma.project.findFirst({ where: { id, userId }, select: { id: true } });
      if (!owned) throw notFound();

      const { technologies, achievements, contributions, ...rest } = input;
      return prisma.$transaction(async (tx) => {
        return tx.project.update({
          where: { id },
          data: { ...rest, ...nestedReplacements({ technologies, achievements, contributions }) },
          select: projectSelect,
        });
      });
    },

    async remove(userId, id) {
      const owned = await prisma.project.findFirst({ where: { id, userId }, select: { id: true } });
      if (!owned) throw notFound();
      // Child rows cascade at the database level.
      await prisma.project.delete({ where: { id } });
    },
  });
}
