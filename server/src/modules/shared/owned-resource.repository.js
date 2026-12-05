import { HttpError } from '../../utils/http-errors.js';

// Every knowledge-base collection is "the current user's rows of one model":
// list, read one, create, update, delete — always scoped to req.user.id.
// Modules configure this factory instead of re-implementing the same
// ownership-scoped queries, so a missing `userId` filter cannot slip in.
//
// `validateWrite` applies cross-field rules against the merged result
// (stored row + incoming changes) and returns a `{path, message}` or null.
export function createOwnedResourceRepository({
  prisma,
  model,                  // Prisma delegate name, e.g. 'education'
  select,
  include,
  orderBy = { createdAt: 'desc' },
  validateWrite,
  beforeCreate,
  beforeUpdate,
  uniqueErrorCode = 'DUPLICATE_RESOURCE',
  uniqueErrorMessage = 'A record with those details already exists.',
}) {
  const delegate = prisma[model];
  if (!delegate) throw new TypeError(`Prisma delegate "${model}" is not available`);

  const projection = include ? { include } : { select };

  // Prisma unique-constraint failures become a controlled 409 rather than a 500.
  async function write(operation) {
    try {
      return await operation();
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new HttpError(409, uniqueErrorCode, uniqueErrorMessage);
      }
      throw error;
    }
  }

  function assertWritable(values) {
    if (!validateWrite) return;
    const issue = validateWrite(values);
    if (issue) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', { details: [issue] });
    }
  }

  return Object.freeze({
    async list(userId, where = {}) {
      return delegate.findMany({ where: { ...where, userId }, orderBy, ...projection });
    },

    async findById(userId, id) {
      const record = await delegate.findFirst({ where: { id, userId }, ...projection });
      if (!record) throw new HttpError(404, 'NOT_FOUND', 'Resource not found.');
      return record;
    },

    async create(userId, input) {
      const data = beforeCreate ? await beforeCreate(input, { userId }) : input;
      assertWritable({ ...data });
      return write(() => delegate.create({ data: { ...data, userId }, ...projection }));
    },

    async update(userId, id, input) {
      // Read the current row first: this both enforces ownership and gives the
      // cross-field rules the values the PATCH did not mention.
      const current = await delegate.findFirst({ where: { id, userId }, ...projection });
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'Resource not found.');

      const data = beforeUpdate ? await beforeUpdate(input, { current, userId }) : input;
      assertWritable({ ...current, ...data });
      return write(() => delegate.update({ where: { id }, data, ...projection }));
    },

    async remove(userId, id) {
      const current = await delegate.findFirst({ where: { id, userId }, select: { id: true } });
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'Resource not found.');
      await delegate.delete({ where: { id } });
    },
  });
}
