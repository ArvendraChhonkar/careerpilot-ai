// Every knowledge-base repository scopes reads and writes by the authenticated
// user. These helpers keep that rule in one place so a new query cannot forget
// it, and they translate "not yours or not there" into one 404 so record ids
// cannot be probed across accounts.
import { HttpError } from '../../utils/http-errors.js';

export function notFound(resource = 'Resource') {
  return new HttpError(404, 'NOT_FOUND', `${resource} not found.`);
}

// Returns the row if it belongs to `userId`, otherwise throws 404.
export async function findOwned(delegate, { id, userId, include, select }) {
  if (!id) throw notFound();
  const row = await delegate.findFirst({
    where: { id, userId },
    ...(include ? { include } : {}),
    ...(select ? { select } : {}),
  });
  if (!row) throw notFound();
  return row;
}

// Builds an update payload only from fields the client actually sent, so a
// PATCH never clears columns it did not mention.
export function pickDefined(source, keys) {
  const data = {};
  for (const key of keys) {
    if (source[key] !== undefined) data[key] = source[key];
  }
  return data;
}

export function pageMeta({ page, pageSize, total }) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    hasNextPage: page * pageSize < total,
  };
}
