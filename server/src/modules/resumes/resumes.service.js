import { HttpError } from '../../utils/http-errors.js';
import { validateTemplate, renderTemplate } from './rendering/template-renderer.js';
import { buildTemplateValues } from './rendering/section-renderer.js';
import { runQualityChecks } from './intelligence/resume-quality.js';
import { resumeContentSchema } from './resumes.validation.js';
import { ALGORITHM_VERSION } from '../matching/scoring/scoring.config.js';
import { RESUME_PROMPT_VERSION } from './intelligence/resume-prompts.js';

// Resume workflow: generate → content review → approve → compile → version.
//
// The state machine is enforced here rather than trusted from the client:
// compile refuses anything not APPROVED, and approval refuses anything that is
// not in CONTENT_REVIEW.

const COMPILABLE_STATUSES = new Set(['APPROVED']);
const REVIEWABLE_STATUSES = new Set(['CONTENT_REVIEW', 'APPROVED']);

export function createResumeService({
  repository,
  contextService,
  contentService,
  compiler,
  storage,
  templates,
  quality = runQualityChecks,
  logger,
  now = () => new Date(),
}) {
  return Object.freeze({
    // --- generation -----------------------------------------------------

    // Queues a generation row; the worker does the AI call and validation.
    async queueGeneration({ userId, jobId, jobMatchId, templateId, options = {} }) {
      const template = await repository.findTemplate(userId, templateId);
      if (!template) throw new HttpError(404, 'NOT_FOUND', 'Resume template not found.');

      const generation = await repository.createGeneration({ userId, jobId, jobMatchId, templateId, options });
      logger?.info({ generationId: generation.id }, 'Resume generation queued');
      return generation;
    },

    // Runs one claimed generation. Never overwrites an approved version.
    async executeGeneration(generation) {
      try {
        const context = await contextService.collect({
          userId: generation.userId,
          jobId: generation.jobId,
          jobMatchId: generation.jobMatchId,
          options: generation.options ?? {},
        });

        if (await repository.isCancelRequested(generation.id)) {
          await repository.updateGeneration(generation.id, { status: 'CANCELLED' });
          return { status: 'CANCELLED' };
        }

        const reviewable = await contentService.buildReviewable({
          context,
          userId: generation.userId,
          useAi: generation.options?.useAi !== false,
        });

        const qualityReport = quality({
          content: reviewable.content,
          requirements: context.requirements,
          corpus: context.corpus,
        });

        await repository.updateGeneration(generation.id, {
          status: 'CONTENT_REVIEW',
          content: reviewable.content,
          qualityReport,
          provider: reviewable.provider,
          model: reviewable.model,
          algorithmVersion: ALGORITHM_VERSION,
          promptVersion: RESUME_PROMPT_VERSION,
          leaseOwner: null,
          leaseExpiresAt: null,
        });

        return { status: 'CONTENT_REVIEW', mode: reviewable.mode };
      } catch (error) {
        // The row records a safe code; the content already stored is untouched.
        await repository.updateGeneration(generation.id, {
          status: 'FAILED',
          lastErrorCode: String(error?.code ?? 'GENERATION_FAILED').slice(0, 60),
          leaseOwner: null,
          leaseExpiresAt: null,
        }).catch(() => {});
        logger?.warn({ generationId: generation.id, errorCode: error?.code }, 'Resume generation failed');
        throw error;
      }
    },

    // --- review ---------------------------------------------------------

    async getContent(userId, id) {
      const generation = await repository.findGeneration(userId, id);
      if (!generation) throw new HttpError(404, 'NOT_FOUND', 'Resume generation not found.');
      return {
        id: generation.id,
        status: generation.status,
        // The user edits the approved copy; before approval the generated copy is shown.
        content: generation.approvedContent ?? generation.content,
        qualityReport: generation.qualityReport,
      };
    },

    // Applies a user edit. Edits go to `approvedContent` so a later regeneration
    // can never silently discard them, and are schema-validated.
    async updateContent(userId, id, content) {
      const generation = await repository.findGeneration(userId, id);
      if (!generation) throw new HttpError(404, 'NOT_FOUND', 'Resume generation not found.');
      if (!REVIEWABLE_STATUSES.has(generation.status)) {
        throw new HttpError(409, 'INVALID_STATE', `Content cannot be edited while the generation is ${generation.status}.`);
      }

      const parsed = resumeContentSchema.safeParse(content);
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Resume content is not valid', {
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        });
      }

      const updated = await repository.updateGeneration(id, {
        approvedContent: parsed.data,
        // An edit after approval returns the resume to review.
        status: 'CONTENT_REVIEW',
        approvedAt: null,
      });
      return updated;
    },

    async approve(userId, id) {
      const generation = await repository.findGeneration(userId, id);
      if (!generation) throw new HttpError(404, 'NOT_FOUND', 'Resume generation not found.');
      if (generation.status !== 'CONTENT_REVIEW') {
        throw new HttpError(409, 'INVALID_STATE', `Only content in review can be approved (currently ${generation.status}).`);
      }
      if (!generation.approvedContent && !generation.content) {
        throw new HttpError(409, 'NOTHING_TO_APPROVE', 'There is no content to approve.');
      }

      const approved = generation.approvedContent ?? generation.content;
      return repository.updateGeneration(id, {
        approvedContent: approved,
        status: 'APPROVED',
        approvedAt: now(),
      });
    },

    async regenerate(userId, id, options = {}) {
      const generation = await repository.findGeneration(userId, id);
      if (!generation) throw new HttpError(404, 'NOT_FOUND', 'Resume generation not found.');
      if (generation.status === 'COMPLETED') {
        throw new HttpError(409, 'INVALID_STATE', 'A completed resume cannot be regenerated in place; create a new generation.');
      }
      // Regeneration clears the generated copy only; approvedContent is kept so
      // user edits survive until they approve the new draft.
      return repository.updateGeneration(id, {
        status: 'DRAFT',
        content: null,
        options: { ...(generation.options ?? {}), ...options },
        nextAttemptAt: now(),
      });
    },

    // --- compilation ----------------------------------------------------

    async compile(userId, id) {
      const generation = await repository.findGeneration(userId, id);
      if (!generation) throw new HttpError(404, 'NOT_FOUND', 'Resume generation not found.');
      if (!COMPILABLE_STATUSES.has(generation.status)) {
        throw new HttpError(409, 'NOT_APPROVED', 'Only approved content can be compiled.');
      }

      const available = await compiler.isAvailable();
      if (!available) {
        throw new HttpError(503, 'COMPILER_UNAVAILABLE', 'The LaTeX compiler is not available on this server.');
      }

      const template = await templates.load(generation.templateId, userId);
      validateTemplate(template.source);

      // Contact details are read from the user's own profile, not the model.
      const header = await templates.loadHeader(userId);
      const content = generation.approvedContent ?? generation.content;
      const latex = renderResume({ template: template.source, content, header });
      const result = await compiler.compile(latex);

      // The .tex is stored first so a version never references a missing file.
      const { storageKey: latexKey } = await storage.upload(Buffer.from(latex, 'utf8'), { extension: 'tex' });
      const { storageKey: pdfKey } = await storage.upload(result.pdf, { extension: 'pdf' });

      const version = await repository.createVersion({
        userId,
        generationId: id,
        contentSnapshot: generation.approvedContent,
        templateSnapshot: { templateId: template.id, name: template.name, version: template.updatedAt },
        latexStorageKey: latexKey,
      });

      await repository.updateVersion(version.id, {
        pdfStorageKey: pdfKey,
        pageCount: result.pageCount,
        compilationStatus: 'COMPILED',
      });

      await repository.updateGeneration(id, { status: 'COMPLETED' });

      return { versionId: version.id, versionNumber: version.versionNumber, pageCount: result.pageCount };
    },

    // --- reads ----------------------------------------------------------

    listGenerations: (userId, query) => repository.listGenerations(userId, query),
    findGeneration: (userId, id) => repository.findGeneration(userId, id),
    listVersions: (userId, generationId) => repository.listVersions(userId, generationId),
    findVersion: (userId, id) => repository.findVersion(userId, id),
    requestCancel: (userId, id) => repository.requestCancel(userId, id),
  });
}

// Renders the approved content through the template.
//
// Template structure is trusted; every value substituted into it was escaped by
// its section renderer. Contact details come from the user's own profile row,
// which the caller supplies, so they are never model-authored.
export function renderResume({ template, content, header }) {
  if (!content) {
    throw new HttpError(409, 'NOTHING_TO_RENDER', 'There is no approved content to render.');
  }

  const values = buildTemplateValues({
    header: {
      name: header?.name ?? '',
      email: header?.email ?? '',
      phone: header?.phone ?? '',
      location: header?.location ?? '',
      linkedinUrl: header?.linkedinUrl ?? null,
      githubUrl: header?.githubUrl ?? null,
      websiteUrl: header?.websiteUrl ?? null,
      portfolioUrl: header?.portfolioUrl ?? null,
    },
    content,
  });
  return renderTemplate(template, values);
}
