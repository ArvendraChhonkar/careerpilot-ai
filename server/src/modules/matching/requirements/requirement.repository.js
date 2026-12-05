import { createHash } from 'node:crypto';
import { extractionConfidence, extractRequirements } from './requirement-extractor.js';
import { REQUIREMENT_PARSER_VERSION } from './requirement.schema.js';

// Caches extracted requirements per job. A profile is reused while the job's
// description hash and parser version are unchanged, so an LLM is never called
// twice for identical text — the main cost control for this phase.
export function hashJobDescription(job) {
  return createHash('sha256')
    .update(JSON.stringify([
      job.title ?? '',
      job.description ?? '',
      job.requirements ?? [],
      job.responsibilities ?? [],
      job.employmentType ?? '',
      job.workMode ?? '',
    ]), 'utf8')
    .digest('hex');
}

export function createRequirementRepository({ prisma }) {
  return Object.freeze({
    async find(jobId) {
      return prisma.jobRequirementProfile.findUnique({ where: { jobId } });
    },

    async save({ jobId, sourceContentHash, requirements, confidence, method = 'DETERMINISTIC', provider = null, model = null, status = 'EXTRACTED', parserVersion = REQUIREMENT_PARSER_VERSION }) {
      const data = {
        jobId,
        sourceContentHash,
        parserVersion,
        extractionMethod: method,
        provider,
        model,
        requirements,
        confidence,
        status,
        extractedAt: new Date(),
      };
      return prisma.jobRequirementProfile.upsert({
        where: { jobId },
        create: data,
        update: data,
      });
    },
  });
}

// Returns cached requirements, or extracts and stores them when the job text
// changed. `aiExtractor` is optional: without it extraction stays deterministic.
export function createRequirementService({ repository, aiExtractor, logger }) {
  return Object.freeze({
    async getOrExtract(job, { force = false } = {}) {
      const contentHash = hashJobDescription(job);
      const cached = await repository.find(job.id);

      const cacheValid = cached
        && !force
        && cached.sourceContentHash === contentHash
        && cached.parserVersion === REQUIREMENT_PARSER_VERSION
        && cached.status === 'EXTRACTED';

      if (cacheValid) {
        return { requirements: cached.requirements, cached: true, confidence: cached.confidence, method: cached.extractionMethod };
      }

      const deterministic = extractRequirements({
        description: job.description,
        title: job.title,
        department: job.department,
        requirements: job.requirements,
        responsibilities: job.responsibilities,
        employmentType: job.employmentType,
        workMode: job.workMode,
      });

      let requirements = deterministic;
      let method = 'DETERMINISTIC';
      let provider = null;
      let model = null;

      // AI extraction is a supplement, never a dependency. It runs only when the
      // deterministic pass found too little and an extractor was provided.
      const tooThin = deterministic.requiredSkills.length < 2;
      if (aiExtractor && tooThin) {
        try {
          const enhanced = await aiExtractor({
            job,
            baseline: deterministic,
          });
          if (enhanced?.requiredSkills?.length) {
            requirements = enhanced;
            method = 'HYBRID';
            provider = enhanced.provider ?? null;
            model = enhanced.model ?? null;
          }
        } catch (error) {
          // A failed AI pass must not fail matching; the deterministic result stands.
          logger?.warn({ jobId: job.id, errorCode: error?.code ?? 'AI_EXTRACTION_FAILED' }, 'AI requirement extraction failed');
        }
      }

      const confidence = extractionConfidence(requirements);
      await repository.save({
        jobId: job.id,
        sourceContentHash: contentHash,
        requirements,
        confidence,
        method,
        provider,
        model,
        // A thin description still produces a valid, deterministic result, so it
        // is cached as EXTRACTED; low confidence is carried separately by the
        // `confidence` field rather than by refusing to cache.
        status: 'EXTRACTED',
      });

      return { requirements, cached: false, confidence, method };
    },
  });
}

export { extractionConfidence, extractRequirements, REQUIREMENT_PARSER_VERSION };
