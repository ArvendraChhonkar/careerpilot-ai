-- CreateEnum
CREATE TYPE "AIProviderMode" AS ENUM ('LOCAL', 'CLOUD', 'AUTO');

-- CreateEnum
CREATE TYPE "IndexStatus" AS ENUM ('IDLE', 'INDEXING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "AIUserSettings" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "preferredProvider" "AIProviderMode" NOT NULL DEFAULT 'LOCAL',
    "allowCloudProcessing" BOOLEAN NOT NULL DEFAULT false,
    "allowCloudFallback" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AIUserSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeIndexState" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "IndexStatus" NOT NULL DEFAULT 'IDLE',
    "lastIndexedAt" TIMESTAMPTZ(3),
    "staleSince" TIMESTAMPTZ(3),
    "sourceCount" INTEGER NOT NULL DEFAULT 0,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "embeddingProvider" VARCHAR(40),
    "embeddingModel" VARCHAR(120),
    "embeddingDimensions" INTEGER,
    "lastErrorCode" VARCHAR(60),
    "lastErrorMessage" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "KnowledgeIndexState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeChunk" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sourceType" VARCHAR(40) NOT NULL,
    "sourceId" UUID NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "content" TEXT NOT NULL,
    "contentHash" VARCHAR(64) NOT NULL,
    "embedding" vector(768),
    "embeddingProvider" VARCHAR(40) NOT NULL,
    "embeddingModel" VARCHAR(120) NOT NULL,
    "embeddingDimensions" INTEGER NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AIUserSettings_userId_key" ON "AIUserSettings"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeIndexState_userId_key" ON "KnowledgeIndexState"("userId");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_userId_idx" ON "KnowledgeChunk"("userId");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_userId_sourceType_sourceId_idx" ON "KnowledgeChunk"("userId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeChunk_sourceType_sourceId_chunkIndex_key" ON "KnowledgeChunk"("sourceType", "sourceId", "chunkIndex");

-- AddForeignKey
ALTER TABLE "AIUserSettings" ADD CONSTRAINT "AIUserSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeIndexState" ADD CONSTRAINT "KnowledgeIndexState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written additions: Prisma cannot express pgvector index operators.
-- HNSW with cosine distance matches the `<=>` operator used for retrieval.
-- Vector searches always filter by "userId", and the user filter is applied in
-- the same query, so isolation never depends on post-processing.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE INDEX "KnowledgeChunk_embedding_hnsw_idx"
    ON "KnowledgeChunk" USING hnsw ("embedding" vector_cosine_ops);

-- Change detection lookups scan by user + source without touching the vector.
CREATE INDEX "KnowledgeChunk_userId_sourceType_idx"
    ON "KnowledgeChunk" ("userId", "sourceType");
