import { HttpError } from '../../utils/http-errors.js';

const publicationSelect = Object.freeze({
  id: true,
  title: true,
  abstract: true,
  venue: true,
  publishedOn: true,
  doiOrUrl: true,
  authors: { select: { name: true, position: true }, orderBy: { position: 'asc' } },
  createdAt: true,
  updatedAt: true,
});

function notFound() {
  return new HttpError(404, 'NOT_FOUND', 'Publication not found.');
}

// Authors are stored as ordered child rows; the API exposes them as a plain
// name list so clients never have to manage join rows.
function toResponse(row) {
  if (!row) return null;
  return { ...row, authors: row.authors.map((author) => author.name) };
}

function authorRows(authors) {
  return authors ? { create: authors.map((name, position) => ({ name, position })) } : undefined;
}

export function createPublicationsRepository({ prisma }) {
  return Object.freeze({
    async list(userId) {
      const rows = await prisma.publication.findMany({
        where: { userId },
        orderBy: [{ publishedOn: 'desc' }, { createdAt: 'desc' }],
        select: publicationSelect,
      });
      return rows.map(toResponse);
    },

    async findById(userId, id) {
      const row = await prisma.publication.findFirst({ where: { id, userId }, select: publicationSelect });
      if (!row) throw notFound();
      return toResponse(row);
    },

    async create(userId, input) {
      const { authors, ...rest } = input;
      const row = await prisma.publication.create({
        data: { ...rest, userId, authors: authorRows(authors) },
        select: publicationSelect,
      });
      return toResponse(row);
    },

    async update(userId, id, input) {
      const current = await prisma.publication.findFirst({ where: { id, userId }, select: { id: true } });
      if (!current) throw notFound();

      const { authors, ...rest } = input;
      // Replacing authors is a delete-then-create inside one transaction so a
      // failure cannot leave the publication with partial authorship.
      const row = await prisma.$transaction(async (tx) => {
        if (authors) {
          await tx.publicationAuthor.deleteMany({ where: { publicationId: id } });
        }
        return tx.publication.update({
          where: { id },
          data: { ...rest, ...(authors ? { authors: authorRows(authors) } : {}) },
          select: publicationSelect,
        });
      });
      return toResponse(row);
    },

    async remove(userId, id) {
      const current = await prisma.publication.findFirst({ where: { id, userId }, select: { id: true } });
      if (!current) throw notFound();
      await prisma.publication.delete({ where: { id } });
    },
  });
}
