import { randomUUID } from 'node:crypto';

// Mirrors only the Prisma calls the auth service and /api/users/me use, so
// API tests exercise real service logic without a live database. Uniqueness and
// conditional-update semantics follow PostgreSQL so races are meaningful.
export function createFakePrisma({ now = () => new Date() } = {}) {
  const users = new Map();
  const refreshTokens = new Map();

  function clone(row) {
    return row ? { ...row } : null;
  }

  function pick(row, select) {
    if (!row) return null;
    if (!select) return clone(row);
    const out = {};
    for (const [field, enabled] of Object.entries(select)) {
      if (enabled && field in row) out[field] = row[field];
    }
    return out;
  }

  const user = {
    async findUnique({ where, select }) {
      const row = where.email !== undefined
        ? [...users.values()].find((candidate) => candidate.email === where.email)
        : where.id !== undefined ? users.get(where.id) : undefined;
      return pick(row, select);
    },
    async create({ data, select }) {
      if ([...users.values()].some((candidate) => candidate.email === data.email)) {
        const error = new Error('Unique constraint failed on the fields: (`email`)');
        error.code = 'P2002';
        throw error;
      }
      const nowDate = now();
      const row = {
        id: randomUUID(),
        role: 'USER',
        createdAt: nowDate,
        updatedAt: nowDate,
        lastLoginAt: null,
        ...data,
      };
      users.set(row.id, row);
      return pick(row, select);
    },
    async update({ where, data, select }) {
      const row = users.get(where.id);
      if (!row) throw new Error('Record to update not found.');
      Object.assign(row, data, { updatedAt: now() });
      return pick(row, select);
    },
  };

  const refreshToken = {
    async create({ data }) {
      const row = {
        id: randomUUID(),
        createdAt: now(),
        consumedAt: null,
        revokedAt: null,
        ...data,
      };
      refreshTokens.set(row.id, row);
      return clone(row);
    },
    async findUnique({ where, select }) {
      const row = where.tokenHash !== undefined
        ? [...refreshTokens.values()].find((candidate) => candidate.tokenHash === where.tokenHash)
        : refreshTokens.get(where.id);
      return pick(row, select);
    },
    async updateMany({ where, data }) {
      let count = 0;
      for (const row of refreshTokens.values()) {
        const matches =
          (where.id === undefined || row.id === where.id) &&
          (where.familyId === undefined || row.familyId === where.familyId) &&
          (where.consumedAt === undefined || row.consumedAt === where.consumedAt) &&
          (where.revokedAt === undefined || row.revokedAt === where.revokedAt);
        if (!matches) continue;
        Object.assign(row, data);
        count += 1;
      }
      return { count };
    },
  };

  return {
    user,
    refreshToken,
    // Test helpers (not part of the Prisma surface).
    _users: users,
    _refreshTokens: refreshTokens,
    _refreshTokenRows: () => [...refreshTokens.values()].map(clone),
  };
}
