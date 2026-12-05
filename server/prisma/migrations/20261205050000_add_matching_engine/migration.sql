-- CreateEnum
CREATE TYPE "RequirementImportance" AS ENUM ('REQUIRED', 'PREFERRED');

-- CreateEnum
CREATE TYPE "ExtractionMethod" AS ENUM ('DETERMINISTIC', 'AI', 'HYBRID');

-- CreateEnum
CREATE TYPE "ExtractionStatus" AS ENUM ('PENDING', 'EXTRACTED', 'FAILED', 'NEEDS_REVIEW');

-- CreateEnum
CREATE TYPE "MatchBand" AS ENUM ('EXCELLENT', 'STRONG', 'MODERATE', 'WEAK', 'UNSUITABLE');

-- CreateEnum
CREATE TYPE "MatchConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "EligibilityStatus" AS ENUM ('ELIGIBLE', 'POTENTIAL_ISSUE', 'NOT_ELIGIBLE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "RetrievalMode" AS ENUM ('SEMANTIC', 'STRUCTURED_FALLBACK', 'NONE');

-- CreateEnum
CREATE TYPE "MatchFeedbackValue" AS ENUM ('INTERESTED', 'DISMISSED', 'VIEWED');

-- CreateEnum
CREATE TYPE "MatchRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "JobRequirementProfile" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "sourceContentHash" VARCHAR(64) NOT NULL,
    "parserVersion" VARCHAR(20) NOT NULL,
    "extractionMethod" "ExtractionMethod" NOT NULL,
    "provider" VARCHAR(40),
    "model" VARCHAR(120),
    "requirements" JSONB NOT NULL,
    "confidence" INTEGER NOT NULL DEFAULT 0,
    "status" "ExtractionStatus" NOT NULL DEFAULT 'PENDING',
    "extractedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobRequirementProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchingRun" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "MatchRunStatus" NOT NULL DEFAULT 'QUEUED',
    "filters" JSONB NOT NULL DEFAULT '{}',
    "options" JSONB NOT NULL DEFAULT '{}',
    "leaseOwner" VARCHAR(120),
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelRequestedAt" TIMESTAMPTZ(3),
    "totalJobs" INTEGER NOT NULL DEFAULT 0,
    "processedJobs" INTEGER NOT NULL DEFAULT 0,
    "matchedJobs" INTEGER NOT NULL DEFAULT 0,
    "failedJobs" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" VARCHAR(60),
    "algorithmVersion" VARCHAR(20) NOT NULL DEFAULT 'v1',
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MatchingRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobMatch" (
    "id" UUID NOT NULL,
    "matchingRunId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "matchScore" INTEGER NOT NULL,
    "matchBand" "MatchBand" NOT NULL,
    "matchConfidence" "MatchConfidence" NOT NULL,
    "eligibilityStatus" "EligibilityStatus" NOT NULL,
    "scoreBreakdown" JSONB NOT NULL,
    "matchedSkills" JSONB NOT NULL,
    "notEvidencedSkills" JSONB NOT NULL,
    "relevantProjects" JSONB NOT NULL,
    "relevantExperience" JSONB NOT NULL,
    "educationEvidence" JSONB NOT NULL,
    "preferenceAlignment" JSONB NOT NULL,
    "explanation" TEXT,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "retrievalMode" "RetrievalMode" NOT NULL DEFAULT 'NONE',
    "algorithmVersion" VARCHAR(20) NOT NULL,
    "profileFingerprint" VARCHAR(64) NOT NULL,
    "jobFingerprint" VARCHAR(64) NOT NULL,
    "feedback" "MatchFeedbackValue",
    "feedbackAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobMatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobRequirementProfile_jobId_key" ON "JobRequirementProfile"("jobId");

-- CreateIndex
CREATE INDEX "JobRequirementProfile_sourceContentHash_idx" ON "JobRequirementProfile"("sourceContentHash");

-- CreateIndex
CREATE INDEX "JobRequirementProfile_status_idx" ON "JobRequirementProfile"("status");

-- CreateIndex
CREATE INDEX "MatchingRun_userId_createdAt_idx" ON "MatchingRun"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MatchingRun_status_nextAttemptAt_idx" ON "MatchingRun"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "MatchingRun_leaseExpiresAt_idx" ON "MatchingRun"("leaseExpiresAt");

-- CreateIndex
CREATE INDEX "JobMatch_userId_matchScore_idx" ON "JobMatch"("userId", "matchScore");

-- CreateIndex
CREATE INDEX "JobMatch_userId_feedback_idx" ON "JobMatch"("userId", "feedback");

-- CreateIndex
CREATE INDEX "JobMatch_jobId_idx" ON "JobMatch"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "JobMatch_matchingRunId_jobId_key" ON "JobMatch"("matchingRunId", "jobId");

-- AddForeignKey
ALTER TABLE "JobRequirementProfile" ADD CONSTRAINT "JobRequirementProfile_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchingRun" ADD CONSTRAINT "MatchingRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_matchingRunId_fkey" FOREIGN KEY ("matchingRunId") REFERENCES "MatchingRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
