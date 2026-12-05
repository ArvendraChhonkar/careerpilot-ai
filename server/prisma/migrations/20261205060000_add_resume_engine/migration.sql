-- CreateEnum
CREATE TYPE "TemplateType" AS ENUM ('BUILT_IN', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ResumeStatus" AS ENUM ('DRAFT', 'GENERATING', 'CONTENT_REVIEW', 'APPROVED', 'COMPILING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CompilationStatus" AS ENUM ('PENDING', 'COMPILED', 'FAILED');

-- CreateTable
CREATE TABLE "ResumeTemplate" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "templateType" "TemplateType" NOT NULL,
    "sourceStorageKey" VARCHAR(255),
    "mainFile" VARCHAR(120) NOT NULL DEFAULT 'resume.tex',
    "placeholders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ResumeTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResumeGeneration" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "jobMatchId" UUID,
    "templateId" UUID NOT NULL,
    "status" "ResumeStatus" NOT NULL DEFAULT 'DRAFT',
    "provider" VARCHAR(40),
    "model" VARCHAR(120),
    "content" JSONB,
    "approvedContent" JSONB,
    "qualityReport" JSONB,
    "options" JSONB NOT NULL DEFAULT '{}',
    "algorithmVersion" VARCHAR(20) NOT NULL DEFAULT 'v1',
    "promptVersion" VARCHAR(20) NOT NULL DEFAULT 'v1',
    "leaseOwner" VARCHAR(120),
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelRequestedAt" TIMESTAMPTZ(3),
    "lastErrorCode" VARCHAR(60),
    "approvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ResumeGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResumeVersion" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "generationId" UUID NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "latexStorageKey" VARCHAR(255) NOT NULL,
    "pdfStorageKey" VARCHAR(255),
    "contentSnapshot" JSONB NOT NULL,
    "templateSnapshot" JSONB NOT NULL,
    "pageCount" INTEGER,
    "compilationStatus" "CompilationStatus" NOT NULL DEFAULT 'PENDING',
    "compilationError" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResumeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResumeTemplate_userId_templateType_idx" ON "ResumeTemplate"("userId", "templateType");

-- CreateIndex
CREATE INDEX "ResumeTemplate_isBuiltIn_isActive_idx" ON "ResumeTemplate"("isBuiltIn", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ResumeTemplate_userId_name_key" ON "ResumeTemplate"("userId", "name");

-- CreateIndex
CREATE INDEX "ResumeGeneration_userId_createdAt_idx" ON "ResumeGeneration"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ResumeGeneration_status_nextAttemptAt_idx" ON "ResumeGeneration"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ResumeGeneration_jobId_idx" ON "ResumeGeneration"("jobId");

-- CreateIndex
CREATE INDEX "ResumeGeneration_leaseExpiresAt_idx" ON "ResumeGeneration"("leaseExpiresAt");

-- CreateIndex
CREATE INDEX "ResumeVersion_userId_createdAt_idx" ON "ResumeVersion"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ResumeVersion_generationId_versionNumber_key" ON "ResumeVersion"("generationId", "versionNumber");

-- AddForeignKey
ALTER TABLE "ResumeTemplate" ADD CONSTRAINT "ResumeTemplate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeGeneration" ADD CONSTRAINT "ResumeGeneration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeGeneration" ADD CONSTRAINT "ResumeGeneration_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeGeneration" ADD CONSTRAINT "ResumeGeneration_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ResumeTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeVersion" ADD CONSTRAINT "ResumeVersion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeVersion" ADD CONSTRAINT "ResumeVersion_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "ResumeGeneration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

