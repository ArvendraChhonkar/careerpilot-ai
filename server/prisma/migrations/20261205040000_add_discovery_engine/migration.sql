-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'NEEDS_REVIEW', 'REJECTED');

-- CreateEnum
CREATE TYPE "DatePrecision" AS ENUM ('EXACT', 'DAY', 'MONTH', 'YEAR', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "SourceType" AS ENUM ('RSS', 'COMPANY_NEWS', 'DIRECTORY', 'MANUAL', 'ATS', 'GENERIC_CAREER_PAGE');

-- CreateEnum
CREATE TYPE "SourceHealth" AS ENUM ('UNKNOWN', 'HEALTHY', 'DEGRADED', 'FAILING', 'DISABLED');

-- CreateEnum
CREATE TYPE "ATSProvider" AS ENUM ('GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC', 'MANUAL');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'RESEARCH', 'TEMPORARY', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "JobWorkMode" AS ENUM ('REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('OPEN', 'STALE', 'CLOSED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "SavedJobStatus" AS ENUM ('INTERESTED', 'IGNORED');

-- CreateEnum
CREATE TYPE "DiscoveryRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DiscoveryRunTaskStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Startup" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(220) NOT NULL,
    "canonicalDomain" VARCHAR(255),
    "website" VARCHAR(500),
    "careersUrl" VARCHAR(500),
    "careersUrlSource" VARCHAR(500),
    "atsProvider" "ATSProvider",
    "atsBoardToken" VARCHAR(200),
    "description" VARCHAR(4000),
    "industry" VARCHAR(120),
    "headquarters" VARCHAR(200),
    "foundedYear" INTEGER,
    "country" VARCHAR(80),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "firstDiscoveredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEnrichedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Startup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StartupAlias" (
    "id" UUID NOT NULL,
    "startupId" UUID NOT NULL,
    "name" VARCHAR(220) NOT NULL,
    "domain" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StartupAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundingEvent" (
    "id" UUID NOT NULL,
    "startupId" UUID NOT NULL,
    "roundType" VARCHAR(60),
    "amount" DECIMAL(18,2),
    "currency" VARCHAR(3),
    "amountRaw" VARCHAR(120),
    "eventDate" DATE,
    "datePrecision" "DatePrecision" NOT NULL DEFAULT 'UNKNOWN',
    "dateIsProxy" BOOLEAN NOT NULL DEFAULT false,
    "investors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FundingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundingEvidence" (
    "id" UUID NOT NULL,
    "fundingEventId" UUID NOT NULL,
    "sourceItemId" UUID NOT NULL,
    "evidenceExcerpt" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceItem" (
    "id" UUID NOT NULL,
    "sourceName" VARCHAR(120) NOT NULL,
    "sourceType" "SourceType" NOT NULL,
    "originalUrl" VARCHAR(1000) NOT NULL,
    "canonicalUrl" VARCHAR(1000),
    "title" VARCHAR(500),
    "summary" VARCHAR(4000),
    "publishedAt" TIMESTAMPTZ(3),
    "retrievedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contentHash" VARCHAR(64) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "processingStatus" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoverySource" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sourceType" "SourceType" NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "health" "SourceHealth" NOT NULL DEFAULT 'UNKNOWN',
    "lastFetchedAt" TIMESTAMPTZ(3),
    "lastSuccessAt" TIMESTAMPTZ(3),
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" VARCHAR(60),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DiscoverySource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" UUID NOT NULL,
    "startupId" UUID NOT NULL,
    "externalId" VARCHAR(200) NOT NULL,
    "atsProvider" "ATSProvider" NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "department" VARCHAR(200),
    "location" VARCHAR(300),
    "country" VARCHAR(80),
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'UNKNOWN',
    "workMode" "JobWorkMode" NOT NULL DEFAULT 'UNKNOWN',
    "description" TEXT,
    "descriptionHtml" TEXT,
    "requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "responsibilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applicationUrl" VARCHAR(1000),
    "sourceUrl" VARCHAR(1000) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastVerifiedAt" TIMESTAMPTZ(3),
    "status" "JobStatus" NOT NULL DEFAULT 'UNKNOWN',
    "closedAt" TIMESTAMPTZ(3),
    "consecutiveMissingCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedJob" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "status" "SavedJobStatus" NOT NULL DEFAULT 'INTERESTED',
    "notes" VARCHAR(4000),
    "savedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SavedJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveryRun" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "DiscoveryRunStatus" NOT NULL DEFAULT 'QUEUED',
    "filters" JSONB NOT NULL DEFAULT '{}',
    "leaseOwner" VARCHAR(120),
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelRequestedAt" TIMESTAMPTZ(3),
    "sourcesProcessed" INTEGER NOT NULL DEFAULT 0,
    "startupsDiscovered" INTEGER NOT NULL DEFAULT 0,
    "fundingEventsDiscovered" INTEGER NOT NULL DEFAULT 0,
    "jobsDiscovered" INTEGER NOT NULL DEFAULT 0,
    "jobsUpdated" INTEGER NOT NULL DEFAULT 0,
    "errorsCount" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" VARCHAR(60),
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DiscoveryRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Startup_slug_key" ON "Startup"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Startup_canonicalDomain_key" ON "Startup"("canonicalDomain");

-- CreateIndex
CREATE INDEX "Startup_name_idx" ON "Startup"("name");

-- CreateIndex
CREATE INDEX "Startup_industry_idx" ON "Startup"("industry");

-- CreateIndex
CREATE INDEX "Startup_country_idx" ON "Startup"("country");

-- CreateIndex
CREATE INDEX "Startup_verificationStatus_idx" ON "Startup"("verificationStatus");

-- CreateIndex
CREATE INDEX "StartupAlias_name_idx" ON "StartupAlias"("name");

-- CreateIndex
CREATE UNIQUE INDEX "StartupAlias_startupId_name_key" ON "StartupAlias"("startupId", "name");

-- CreateIndex
CREATE INDEX "FundingEvent_startupId_idx" ON "FundingEvent"("startupId");

-- CreateIndex
CREATE INDEX "FundingEvent_eventDate_idx" ON "FundingEvent"("eventDate");

-- CreateIndex
CREATE INDEX "FundingEvent_roundType_idx" ON "FundingEvent"("roundType");

-- CreateIndex
CREATE INDEX "FundingEvidence_sourceItemId_idx" ON "FundingEvidence"("sourceItemId");

-- CreateIndex
CREATE UNIQUE INDEX "FundingEvidence_fundingEventId_sourceItemId_key" ON "FundingEvidence"("fundingEventId", "sourceItemId");

-- CreateIndex
CREATE UNIQUE INDEX "SourceItem_contentHash_key" ON "SourceItem"("contentHash");

-- CreateIndex
CREATE INDEX "SourceItem_sourceName_publishedAt_idx" ON "SourceItem"("sourceName", "publishedAt");

-- CreateIndex
CREATE INDEX "SourceItem_canonicalUrl_idx" ON "SourceItem"("canonicalUrl");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoverySource_name_key" ON "DiscoverySource"("name");

-- CreateIndex
CREATE INDEX "Job_startupId_status_idx" ON "Job"("startupId", "status");

-- CreateIndex
CREATE INDEX "Job_status_publishedAt_idx" ON "Job"("status", "publishedAt");

-- CreateIndex
CREATE INDEX "Job_employmentType_idx" ON "Job"("employmentType");

-- CreateIndex
CREATE INDEX "Job_workMode_idx" ON "Job"("workMode");

-- CreateIndex
CREATE INDEX "Job_lastVerifiedAt_idx" ON "Job"("lastVerifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Job_startupId_atsProvider_externalId_key" ON "Job"("startupId", "atsProvider", "externalId");

-- CreateIndex
CREATE INDEX "SavedJob_userId_savedAt_idx" ON "SavedJob"("userId", "savedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SavedJob_userId_jobId_key" ON "SavedJob"("userId", "jobId");

-- CreateIndex
CREATE INDEX "DiscoveryRun_userId_createdAt_idx" ON "DiscoveryRun"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DiscoveryRun_status_nextAttemptAt_idx" ON "DiscoveryRun"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "DiscoveryRun_leaseExpiresAt_idx" ON "DiscoveryRun"("leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "StartupAlias" ADD CONSTRAINT "StartupAlias_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundingEvent" ADD CONSTRAINT "FundingEvent_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundingEvidence" ADD CONSTRAINT "FundingEvidence_fundingEventId_fkey" FOREIGN KEY ("fundingEventId") REFERENCES "FundingEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundingEvidence" ADD CONSTRAINT "FundingEvidence_sourceItemId_fkey" FOREIGN KEY ("sourceItemId") REFERENCES "SourceItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedJob" ADD CONSTRAINT "SavedJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedJob" ADD CONSTRAINT "SavedJob_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveryRun" ADD CONSTRAINT "DiscoveryRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written additions: expression/index types Prisma does not model.
-- Case-insensitive job search without a second full-text engine.
CREATE INDEX "Job_title_lower_idx" ON "Job" (LOWER("title"));
CREATE INDEX "Startup_name_lower_idx" ON "Startup" (LOWER("name"));

-- The worker claims the oldest due run; this composite supports that scan.
CREATE INDEX "DiscoveryRun_claim_idx" ON "DiscoveryRun" ("status", "nextAttemptAt", "createdAt");

-- Saved-job listing is always scoped to one user and ordered by recency.
CREATE INDEX "SavedJob_userId_updatedAt_idx" ON "SavedJob" ("userId", "updatedAt");
