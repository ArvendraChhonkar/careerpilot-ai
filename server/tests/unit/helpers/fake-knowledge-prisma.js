import { randomUUID } from 'node:crypto';

// Unique constraints the real database enforces. The fake rejects duplicates the
// same way so services that rely on P2002 behave identically under test.
const UNIQUE_CONSTRAINTS = Object.freeze({
  skill: [['userId', 'nameNormalized']],
  education: [],
  projectTechnology: [['projectId', 'name']],
  gitHubRepository: [['userId', 'repoId']],
});

// Minimal in-memory Prisma stand-in for knowledge-base API tests. It supports
// only the query shapes this project uses: equality `where`, `select`, `findFirst`,
// `findUnique`, `count`, `delete`, `update`, `deleteMany`, nested create and
// `$transaction`. Row-scoping by userId is the behaviour under test, so `where`
// matching must be faithful.
function matches(row, where = {}) {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return condition.every((part) => matches(row, part));
    if (key === 'OR') return condition.some((part) => matches(row, part));
    if (condition && typeof condition === 'object' && !(condition instanceof Date) && !Array.isArray(condition)) {
      if ('contains' in condition) {
        const haystack = String(row[key] ?? '').toLowerCase();
        const needle = String(condition.contains).toLowerCase();
        return haystack.includes(needle);
      }
      if ('in' in condition) return condition.in.includes(row[key]);
      return false;
    }
    return row[key] === condition;
  });
}

function project(row, select) {
  if (!row) return null;
  if (!select) return { ...row };
  const out = {};
  for (const key of Object.keys(select)) out[key] = row[key];
  return out;
}

function compare(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return a < b ? -1 : 1;
}

export function createFakeKnowledgePrisma({ now = () => new Date() } = {}) {
  const tables = new Map();
  const table = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };

  function sortRows(rows, orderBy) {
    if (!orderBy) return rows;
    const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
    return [...rows].sort((a, b) => {
      for (const clause of clauses) {
        const [field, direction] = Object.entries(clause)[0];
        const result = compare(a[field], b[field]);
        if (result !== 0) return direction === 'desc' ? -result : result;
      }
      return 0;
    });
  }

  // Projects results to an explicit `select`; keys that name a relation pull the
  // stored children instead of the raw (undefined) column.
  function projectWithRelations(row, select) {
    if (!row) return null;
    if (!select) return { ...row };
    const out = {};
    for (const [key, value] of Object.entries(select)) {
      if (value && typeof value === 'object' && !key.startsWith('_')) {
        out[key] = childrenOf(row, key, value);
      } else if (value) {
        out[key] = row[key];
      }
    }
    return out;
  }

  function childrenOf(row, relation, config = {}) {
    const childName = relation === 'authors' || relation === 'publicationAuthor' ? 'publicationAuthor' : relation;
    const children = table(childName).filter((child) => child._parentId === row.id);
    return sortRows(children, config.orderBy).map((child) => {
      const { _parentId, ...rest } = child;
      return config.select ? project(rest, config.select) : rest;
    });
  }


  // Column defaults from schema.prisma, applied on insert exactly as PostgreSQL
  // would, so responses contain the same fields the real database returns.
  const DEFAULTS = {
    user: { role: 'USER', lastLoginAt: null },
    skill: { category: 'OTHER', level: 'INTERMEDIATE', isVerified: false, description: null, yearsOfExperience: null },
    education: { isCurrent: false, fieldOfStudy: null, specialization: null, gradeType: null, gradeValue: null, description: null },
    project: {
      status: 'PLANNED', visibility: 'PRIVATE', shortDescription: null, detailedDescription: null,
      problemStatement: null, technicalApproach: null, repositoryUrl: null, demoUrl: null,
      startDate: null, endDate: null, role: null, measurableResults: null,
    },
    experience: { type: 'OTHER', isCurrent: false, responsibilities: [], achievements: [], technologies: [] },
    achievement: { description: null, issuingOrganization: null, achievedOn: null, url: null },
    certification: { issueDate: null, expiryDate: null, credentialId: null, credentialUrl: null },
    publication: { abstract: null, venue: null, publishedOn: null, doiOrUrl: null },
    careerPreference: {
      interestedDomains: [], desiredRoles: [], engagementType: 'EITHER', preferredLocations: [],
      workMode: 'FLEXIBLE', minimumCompensation: null, currency: null, companySize: 'SMALL',
      fundingStage: 'ANY', preferredTechnologies: [],
    },
    document: { status: 'UPLOADED', extractedText: null, extractionError: null },
    gitHubRepository: { languages: [], topics: [], stars: 0, forks: 0, readme: null, userRole: null, contributions: null, userConfirmedAt: null, projectId: null },
  };

  // Throws Prisma's P2002 shape when an insert or update would violate a
  // declared unique constraint.
  function assertUnique(name, candidate, { ignoreId } = {}) {
    for (const fields of UNIQUE_CONSTRAINTS[name] ?? []) {
      const duplicate = table(name).find(
        (row) => row.id !== ignoreId && fields.every((field) => row[field] !== undefined && row[field] === candidate[field]),
      );
      if (duplicate) {
        const error = new Error(`Unique constraint failed on the fields: (${fields.join(', ')})`);
        error.code = 'P2002';
        throw error;
      }
    }
  }

  function makeDelegate(name) {
    return {
      async findMany({ where, orderBy, select, include, skip = 0, take } = {}) {
        const rows = sortRows(table(name).filter((row) => matches(row, where)), orderBy);
        const sliced = take === undefined ? rows.slice(skip) : rows.slice(skip, skip + take);
        return sliced.map((row) => (projectWithRelations(row, select)));
      },
      async findFirst({ where, select, include } = {}) {
        const row = table(name).find((candidate) => matches(candidate, where));
        if (!row) return null;
        return projectWithRelations(row, select);
      },
      async findUnique({ where, select } = {}) {
        // Composite keys are expressed as `{ field1_field2: { field1, field2 } }`.
        const composite = Object.entries(where).find(([key]) => key.includes('_'));
        const row = composite
          ? table(name).find((candidate) => Object.entries(composite[1]).every(([field, value]) => candidate[field] === value))
          : table(name).find((candidate) => matches(candidate, where));
        return row ? projectWithRelations(row, select) : null;
      },
      async count({ where } = {}) {
        return table(name).filter((row) => matches(row, where)).length;
      },
      async create({ data, select, include }) {
        const { technologies, achievements, contributions, authors, ...rest } = data;
        assertUnique(name, rest);
        const row = { ...(DEFAULTS[name] ?? {}), id: randomUUID(), createdAt: now(), updatedAt: now(), ...rest };
        table(name).push(row);
        createChildren(row, { technologies, achievements, contributions, authors });
        return projectWithRelations(row, select);
      },
      async update({ where, data, select, include }) {
        const row = table(name).find((candidate) => matches(candidate, where));
        if (!row) throw new Error('Record to update not found.');
        const { technologies, achievements, contributions, authors, ...rest } = data;

        // A `{ deleteMany: {}, create: [...] }` means "replace this relation".
        // Removal happens for every relation before any new children are added.
        for (const [relation, config] of Object.entries({ technologies, achievements, contributions, authors })) {
          if (!config || config.deleteMany === undefined) continue;
          const rows = table(relation === 'authors' ? 'publicationAuthor' : relation);
          for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i]._parentId === row.id) rows.splice(i, 1);
        }
        for (const [relation, config] of Object.entries({ technologies, achievements, contributions, authors })) {
          if (config) createChildren(row, { [relation]: config });
        }

        assertUnique(name, { ...row, ...rest }, { ignoreId: row.id });
        Object.assign(row, rest, { updatedAt: now() });
        return projectWithRelations(row, select);
      },
      async delete({ where }) {
        const rows = table(name);
        const index = rows.findIndex((candidate) => matches(candidate, where));
        if (index === -1) throw new Error('Record to delete does not exist.');
        const [removed] = rows.splice(index, 1);
        // Cascade children, mirroring the database.
        for (const [childName, childRows] of tables) {
          if (childName === name) continue;
          for (let i = childRows.length - 1; i >= 0; i -= 1) {
            if (childRows[i]._parentId === removed.id) childRows.splice(i, 1);
          }
        }
        return removed;
      },
      async deleteMany({ where } = {}) {
        const rows = table(name);
        let count = 0;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (matches(rows[i], where)) { rows.splice(i, 1); count += 1; }
        }
        return { count };
      },
      async updateMany({ where, data }) {
        let count = 0;
        for (const row of table(name)) if (matches(row, where)) { Object.assign(row, data); count += 1; }
        return { count };
      },
      async upsert({ where, create, update, select }) {
        const composite = Object.entries(where).find(([key]) => key.includes('_'));
        const existing = composite
          ? table(name).find((candidate) => Object.entries(composite[1]).every(([field, value]) => candidate[field] === value))
          : table(name).find((candidate) => matches(candidate, where));

        if (existing) {
          Object.assign(existing, update ?? {}, { updatedAt: now() });
          return projectWithRelations(existing, select);
        }
        const row = { ...(DEFAULTS[name] ?? {}), id: randomUUID(), createdAt: now(), updatedAt: now(), ...create };
        table(name).push(row);
        return projectWithRelations(row, select);
      },
    };
  }

  function createChildren(parent, relations) {
    for (const [relation, config] of Object.entries(relations)) {
      if (!config || !Array.isArray(config.create)) continue;
      // Children are stored under their own table name, linked by _parentId for
      // nested reads, and by the real foreign-key column so `where: { publicationId }`
      // style deletes behave as they would in PostgreSQL.
      const childName = relation === 'authors' ? 'publicationAuthor' : relation;
      const foreignKey = { authors: 'publicationId', technologies: 'projectId', achievements: 'projectId', contributions: 'projectId' }[relation];
      for (const item of config.create) {
        table(childName).push({
          id: randomUUID(),
          createdAt: now(),
          _parentId: parent.id,
          ...(foreignKey ? { [foreignKey]: parent.id } : {}),
          ...item,
        });
      }
    }
  }

  const prisma = {};
  for (const name of [
    'user', 'userProfile', 'education', 'skill', 'project', 'experience',
    'achievement', 'certification', 'publication', 'publicationAuthor',
    'careerPreference', 'document', 'gitHubRepository',
    'projectTechnology', 'projectAchievement', 'projectContribution',
  ]) {
    prisma[name] = makeDelegate(name);
  }

  prisma.$transaction = async (arg) => {
    if (typeof arg === 'function') return arg(prisma);
    return Promise.all(arg);
  };

  prisma._tables = tables;
  prisma._rows = (name) => table(name);
  return prisma;
}
