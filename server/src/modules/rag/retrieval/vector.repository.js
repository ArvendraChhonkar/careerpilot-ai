// The only place raw pgvector SQL lives. Prisma cannot model the `vector` type
// or the `<=>` operator, so the embedding column is written and read here with
// parameterised queries.
//
// Isolation rule: every statement that touches vectors filters by `userId`
// inside SQL. Chunks are never fetched and then filtered in JavaScript.

// Formats a plain number array for a `$n::vector` parameter. Values are simple
// numbers that were already validated as finite, and they are still sent as a
// bound parameter, never concatenated into the statement text.
export function toVectorLiteral(vector) {
  if (!Array.isArray(vector) || vector.length === 0) throw new TypeError('A non-empty vector is required');
  for (const value of vector) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Vector values must be finite numbers');
  }
  return `[${vector.join(',')}]`;
}

export function createVectorRepository({ prisma }) {
  return Object.freeze({
    // Inserts one chunk. Called inside the indexing service with the user's id.
    async insertChunk({ userId, sourceType, sourceId, chunkIndex, title, content, contentHash, embedding, embeddingProvider, embeddingModel, embeddingDimensions, metadata }) {
      const vector = toVectorLiteral(embedding);
      const rows = await prisma.$queryRaw`
        INSERT INTO "KnowledgeChunk"
          ("id", "userId", "sourceType", "sourceId", "chunkIndex", "title", "content",
           "contentHash", "embedding", "embeddingProvider", "embeddingModel",
           "embeddingDimensions", "metadata", "createdAt", "updatedAt")
        VALUES
          (gen_random_uuid(), ${userId}::uuid, ${sourceType}, ${sourceId}::uuid, ${chunkIndex},
           ${title}, ${content}, ${contentHash}, ${vector}::vector, ${embeddingProvider},
           ${embeddingModel}, ${embeddingDimensions}, ${JSON.stringify(metadata ?? {})}::jsonb,
           NOW(), NOW())
        RETURNING "id"
      `;
      return rows[0]?.id;
    },

    // Retrieves the most similar chunks for one user. `similarity` is cosine
    // similarity (1 - cosine distance), so higher is better.
    async search({ userId, embedding, topK, minSimilarity = 0 }) {
      const vector = toVectorLiteral(embedding);
      return prisma.$queryRaw`
        SELECT
          "id",
          "sourceType",
          "sourceId",
          "chunkIndex",
          "title",
          "content",
          "metadata",
          1 - ("embedding" <=> ${vector}::vector) AS "similarity"
        FROM "KnowledgeChunk"
        WHERE "userId" = ${userId}::uuid
          AND "embedding" IS NOT NULL
          AND 1 - ("embedding" <=> ${vector}::vector) >= ${minSimilarity}
        ORDER BY "embedding" <=> ${vector}::vector
        LIMIT ${topK}
      `;
    },

    async countForUser(userId) {
      const rows = await prisma.$queryRaw`
        SELECT COUNT(*)::int AS "count" FROM "KnowledgeChunk" WHERE "userId" = ${userId}::uuid
      `;
      return rows[0]?.count ?? 0;
    },

    // Used for change detection: cheap digest lookup that never reads vectors.
    async listSourceHashes(userId) {
      const rows = await prisma.$queryRaw`
        SELECT "sourceType", "sourceId", "chunkIndex", "contentHash"
        FROM "KnowledgeChunk"
        WHERE "userId" = ${userId}::uuid
      `;
      return rows;
    },

    // Removes chunks for source records that no longer exist for this user.
    // Deleting the user's whole index is a separate, explicit operation.
    async deleteChunksForUser(userId) {
      const rows = await prisma.$queryRaw`
        DELETE FROM "KnowledgeChunk" WHERE "userId" = ${userId}::uuid RETURNING "id"
      `;
      return rows.length;
    },

    async deleteChunksForSource({ userId, sourceType, sourceId }) {
      const rows = await prisma.$queryRaw`
        DELETE FROM "KnowledgeChunk"
        WHERE "userId" = ${userId}::uuid
          AND "sourceType" = ${sourceType}
          AND "sourceId" = ${sourceId}::uuid
        RETURNING "id"
      `;
      return rows.length;
    },

    // Replaces one chunk in place when only its text changed; keeps the same id
    // so citations remain stable across re-indexing.
    async updateChunk({ id, userId, content, contentHash, embedding, embeddingProvider, embeddingModel, embeddingDimensions, title, metadata }) {
      const vector = toVectorLiteral(embedding);
      const rows = await prisma.$queryRaw`
        UPDATE "KnowledgeChunk"
        SET "content" = ${content},
            "contentHash" = ${contentHash},
            "embedding" = ${vector}::vector,
            "embeddingProvider" = ${embeddingProvider},
            "embeddingModel" = ${embeddingModel},
            "embeddingDimensions" = ${embeddingDimensions},
            "title" = ${title},
            "metadata" = ${JSON.stringify(metadata ?? {})}::jsonb,
            "updatedAt" = NOW()
        WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid
        RETURNING "id"
      `;
      return rows[0]?.id ?? null;
    },
  });
}
