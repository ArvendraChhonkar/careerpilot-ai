import { HttpError } from '../../../utils/http-errors.js';
import { createProjectSelector, selectSkills, prettyCategory } from './project-selector.js';
import { buildOwnershipIndex, buildOwnedTextCorpus } from './evidence-validator.js';

// Collects everything one resume needs: the user's records, the job, its
// requirements, the optional Phase 6 match, and the selection decisions.
// The profile aggregator is reused so there is one definition of "the user's
// professional data" rather than a second, drifting one.
export function createResumeContextService({ prisma, profileAggregator, requirementService }) {
  const selector = createProjectSelector();

  return Object.freeze({
    async collect({ userId, jobId, jobMatchId, options = {} }) {
      if (!userId) throw new TypeError('collect requires a userId');

      // The job is public data, but the match must belong to this user.
      const [job, match, profile] = await Promise.all([
        prisma.job.findUnique({ where: { id: jobId }, include: { startup: { select: { id: true, name: true, industry: true } } } }),
        jobMatchId
          ? prisma.jobMatch.findFirst({ where: { id: jobMatchId, userId }, select: { id: true, matchScore: true, matchedSkills: true, notEvidencedSkills: true, relevantProjects: true } })
          : Promise.resolve(null),
        profileAggregator.getMatchingProfile(userId),
      ]);

      if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job not found.');
      if (jobMatchId && !match) throw new HttpError(404, 'NOT_FOUND', 'Match not found.');

      const { requirements } = await requirementService.getOrExtract(job);
      const domainTerms = (requirements.domainRequirements ?? []).map((term) => term.toLowerCase());

      const selectedProjects = selector.select({
        projects: profile.projects,
        requirements,
        domainTerms,
        options: {
          maxProjects: options.maxProjects ?? 3,
          pinnedProjectIds: options.pinnedProjectIds ?? [],
          excludedProjectIds: options.excludedProjectIds ?? [],
        },
      });

      const selectedProjectIds = new Set(selectedProjects.map((project) => project.projectId));
      const chosenProjects = (profile.projects ?? []).filter((project) => selectedProjectIds.has(project.id));

      const skillGroups = selectSkills({
        skills: profile.skills,
        requirements,
        projectTechnologies: chosenProjects.flatMap((project) => (project.technologies ?? []).map((tech) => tech.name)),
        experienceTechnologies: (profile.experience ?? []).flatMap((role) => role.technologies ?? []),
      });

      // Experience is included only when it shares something with the job.
      const selectedExperience = (profile.experience ?? []).filter((role) => {
        if ((options.includeAllExperience ?? false)) return true;
        const text = [role.position, role.organization, role.description, ...(role.responsibilities ?? []), ...(role.technologies ?? [])]
          .filter(Boolean).join(' ').toLowerCase();
        const skillHit = [...requirements.requiredSkills, ...requirements.preferredSkills]
          .some((skill) => text.includes(String(skill.name).toLowerCase()));
        const domainHit = domainTerms.some((term) => text.includes(term));
        return skillHit || domainHit;
      });

      return {
        userId,
        job: {
          id: job.id,
          title: job.title,
          description: job.description,
          employmentType: job.employmentType,
          workMode: job.workMode,
          location: job.location,
          startupName: job.startup?.name ?? null,
          industry: job.startup?.industry ?? null,
          status: job.status,
          lastVerifiedAt: job.lastVerifiedAt,
        },
        requirements,
        match,
        profile,
        ownership: buildOwnershipIndex(profile),
        corpus: buildOwnedTextCorpus(profile),
        selectedProjects,
        chosenProjects,
        skillGroups,
        selectedExperience,
        // Education is always included: it is not job-specific.
        education: (profile.education ?? []).slice(0, 3),
        certifications: (options.includeCertifications === false ? [] : (profile.certifications ?? [])),
        publications: (options.includePublications === false ? [] : (profile.publications ?? [])),
        achievements: (options.includeAchievements === false ? [] : (profile.achievements ?? []).slice(0, 5)),
      };
    },

  });
}

export { prettyCategory };
