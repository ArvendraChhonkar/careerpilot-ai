// The API never returns `storageKey` or any filesystem path; this projection is
// the single definition of what a client may see about a document.
export const documentSelect = Object.freeze({
  id: true,
  kind: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  extractionError: true,
  createdAt: true,
  updatedAt: true,
});

// Download and deletion need the key internally but must not leak it.
export const documentInternalSelect = Object.freeze({
  ...documentSelect,
  storageKey: true,
});

export const documentWithTextSelect = Object.freeze({
  ...documentSelect,
  extractedText: true,
});

export function createDocumentsRepository({ prisma }) {
  return Object.freeze({
    async list(userId, where = {}) {
      return prisma.document.findMany({
        where: { ...where, userId },
        orderBy: { createdAt: 'desc' },
        select: documentSelect,
      });
    },

    async findById(userId, id) {
      const row = await prisma.document.findFirst({ where: { id, userId }, select: documentWithTextSelect });
      if (!row) return null;
      return row;
    },

    async findForAccess(userId, id) {
      // Ownership is part of the query: a document belonging to someone else is
      // indistinguishable from one that does not exist.
      return prisma.document.findFirst({ where: { id, userId }, select: documentInternalSelect });
    },

    async create(userId, data) {
      return prisma.document.create({ data: { userId, ...data }, select: documentSelect });
    },

    async markExtraction(id, { status, extractedText, extractionError }) {
      return prisma.document.update({
        where: { id },
        data: { status, extractedText, extractionError },
        select: documentSelect,
      });
    },

    async remove(userId, id) {
      const row = await prisma.document.findFirst({ where: { id, userId }, select: { id: true, storageKey: true } });
      if (!row) return null;
      await prisma.document.delete({ where: { id } });
      return row;
    },
  });
}
