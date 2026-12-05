import { buildResumeSystemPrompt, buildResumeUserPrompt, RESUME_PROMPT_VERSION } from './resume-prompts.js';
import { validateGeneratedContent } from './evidence-validator.js';
import { generatedContentJsonSchema, generatedContentSchema } from '../resumes.validation.js';
import { CompilationError } from '../compilation/tectonic-compiler.js';

export class ResumeGenerationError extends Error {
  constructor(code, message, statusCode = 502) {
    super(message);
    this.name = 'ResumeGenerationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isoDate(value) {
  if (!value) return null;
  try {
    return new Date(value).toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

// Builds the final resume JSON handed to the user for review.
//
// The AI contributes prose only. Every factual field — institution, employer,
// dates, technologies, certification names — is copied from the database, so
// even a confused model cannot alter them.
export function assembleResumeContent({ context, validated }) {
  const projectById = new Map(context.chosenProjects.map((project) => [project.id, project]));
  const experienceById = new Map(context.selectedExperience.map((role) => [role.id, role]));

  const projects = (validated.projects ?? [])
    .map((entry) => {
      const project = projectById.get(entry.projectId);
      if (!project) return null;
      const selection = context.selectedProjects.find((item) => item.projectId === project.id);
      return {
        projectId: project.id,
        title: project.name,
        technologies: selection?.selectedTechnologies ?? (project.technologies ?? []).map((tech) => tech.name),
        bullets: entry.bullets.map((bullet) => ({
          content: bullet.content,
          sourceReferences: [{ sourceType: 'PROJECT', sourceId: project.id }],
        })),
      };
    })
    .filter(Boolean);

  const experience = (validated.experience ?? [])
    .map((entry) => {
      const role = experienceById.get(entry.experienceId);
      if (!role || entry.bullets.length === 0) return null;
      return {
        experienceId: role.id,
        position: role.position,
        organization: role.organization,
        // Dates come from the record, never from the model.
        startDate: isoDate(role.startDate),
        endDate: role.isCurrent ? null : isoDate(role.endDate),
        bullets: entry.bullets.map((bullet) => ({
          content: bullet.content,
          sourceReferences: [{ sourceType: 'EXPERIENCE', sourceId: role.id }],
        })),
      };
    })
    .filter(Boolean);

  const profileId = context.profile.profile?.id;
  const summaryReferences = profileId ? [{ sourceType: 'USER_PROFILE', sourceId: profileId }] : [];

  return {
    professionalSummary: {
      // A summary that failed the numeric check falls back to the user's own
      // headline rather than publishing an unsupported figure.
      content: validated.summary
        ?? context.profile.profile?.headline
        ?? `${context.profile.displayName ?? 'Candidate'} — ${context.job.title}`,
      sourceReferences: summaryReferences,
    },
    skills: context.skillGroups,
    projects,
    experience,
    education: (context.education ?? []).map((entry) => ({
      educationId: entry.id,
      institution: entry.institution,
      degree: entry.degree,
      fieldOfStudy: entry.fieldOfStudy ?? null,
      gradeType: entry.gradeType ?? null,
      gradeValue: entry.gradeValue ?? null,
      startDate: isoDate(entry.startDate),
      endDate: entry.endDate ? isoDate(entry.endDate) : null,
    })),
    certifications: (context.certifications ?? []).map((cert) => ({
      certificationId: cert.id,
      name: cert.name,
      issuingOrganization: cert.issuingOrganization ?? null,
      issueDate: isoDate(cert.issueDate),
    })),
    publications: (context.publications ?? []).map((publication) => ({
      publicationId: publication.id,
      title: publication.title,
      venue: publication.venue ?? null,
      publishedOn: isoDate(publication.publishedOn),
      doiOrUrl: publication.doiOrUrl ?? null,
    })),
    achievements: (context.achievements ?? []).map((item) => ({
      achievementId: item.id,
      title: item.title,
      issuingOrganization: item.issuingOrganization ?? null,
    })),
  };
}

// Deterministic content used when no AI provider is available: it keeps the
// user's own recorded wording verbatim instead of inventing prose.
export function buildDeterministicGeneratedContent(context) {
  return {
    professionalSummary: context.profile.profile?.headline
      ?? `Candidate with ${(context.profile.skills ?? []).length} recorded skills applying for ${context.job.title}.`,
    projectBullets: context.chosenProjects.map((project) => ({
      projectId: project.id,
      bullets: [project.shortDescription ?? project.detailedDescription ?? project.name].slice(0, 1),
    })),
    experienceBullets: context.selectedExperience.map((role) => ({
      experienceId: role.id,
      bullets: (role.responsibilities ?? []).slice(0, 3),
    })),
    skillCategories: context.skillGroups.map((group) => ({ category: group.category, items: group.items })),
  };
}

export function createResumeContentService({ aiService, settingsService, logger, buildModelContext }) {
  return Object.freeze({
    async generate({ context, userId, useAi = true, providerMode }) {
      if (!useAi || !aiService || !settingsService) {
        return {
          generated: buildDeterministicGeneratedContent(context),
          provider: null,
          model: null,
          mode: 'DETERMINISTIC',
        };
      }

      try {
        const settings = await settingsService.consentFor(userId);
        const result = await aiService.generateStructured({
          task: 'RESUME_CONTENT',
          mode: providerMode,
          settings,
          systemPrompt: buildResumeSystemPrompt(),
          // The prompt builder expects the compact model view, not the full
          // internal context (which holds ids and other records the model must
          // not see).
          userPrompt: buildResumeUserPrompt(buildModelContext(context)),
          schema: generatedContentJsonSchema,
          zodSchema: generatedContentSchema,
          temperature: 0.3,
        });
        return {
          generated: result.data,
          provider: result.provider ?? null,
          model: result.model ?? null,
          mode: 'AI',
        };
      } catch (error) {
        // A provider failure must not fabricate a resume, but it also must not
        // destroy the attempt: the caller records the failure and the user can
        // retry or fall back to deterministic content.
        //
        // A programming error (no AIError code) is re-thrown untouched so a bug
        // is never reported to the user as "the AI provider is unavailable".
        const isAiError = typeof error?.code === 'string';
        logger?.warn({ errorCode: error?.code ?? 'RESUME_GENERATION_BUG', reason: String(error?.message ?? '').slice(0, 200) }, 'Resume content generation failed');
        if (!isAiError) throw error;

        throw new ResumeGenerationError(
          error.code,
          'The AI provider could not generate resume content. Try again or use deterministic content.',
          error.statusCode ?? 503,
        );
      }
    },

    // Wraps generation + validation + assembly into the reviewable document.
    async buildReviewable({ context, userId, useAi = true, providerMode }) {
      const { generated, provider, model, mode } = await this.generate({ context, userId, useAi, providerMode });

      const validated = validateGeneratedContent(generated, {
        profile: context.profile,
        // Ownership and corpus come from the collected context; without them
        // no claim can be checked against the user's records.
        ownership: context.ownership,
        corpus: context.corpus,
      });

      const content = assembleResumeContent({ context, validated });

      return {
        content,
        provider,
        model,
        mode,
        validation: {
          issues: validated.issues,
          rejected: validated.rejected,
          needsReview: validated.needsReview,
        },
      };
    },
  });
}

export { RESUME_PROMPT_VERSION, CompilationError };
