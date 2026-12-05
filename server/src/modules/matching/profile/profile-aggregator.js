import { createHash } from 'node:crypto';
import { canonicalSkillKey } from '../skills/skill-aliases.js';
import { buildEvidenceIndex, extractSkillMentions } from '../skills/skill-matcher.js';

// Loads every structured professional record for ONE user. Every query filters
// by userId; the aggregator cannot be asked for another user's profile.
export function createProfileAggregator({ prisma }) {
  return Object.freeze({
    async getMatchingProfile(userId) {
      if (!userId) throw new TypeError('getMatchingProfile requires a userId');

      const [
        user,
        profile,
        education,
        skills,
        projects,
        experience,
        certifications,
        publications,
        achievements,
        githubRepositories,
        preferences,
      ] = await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }),
        prisma.userProfile.findUnique({ where: { userId } }),
        prisma.education.findMany({ where: { userId }, orderBy: { startDate: 'desc' } }),
        prisma.skill.findMany({ where: { userId }, orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
        prisma.project.findMany({
          where: { userId },
          include: {
            technologies: true,
            achievements: true,
            contributions: true,
          },
          orderBy: { updatedAt: 'desc' },
        }),
        prisma.experience.findMany({ where: { userId }, orderBy: { startDate: 'desc' } }),
        prisma.certification.findMany({ where: { userId } }),
        prisma.publication.findMany({ where: { userId }, include: { authors: { orderBy: { position: 'asc' } } } }),
        prisma.achievement.findMany({ where: { userId } }),
        prisma.gitHubRepository.findMany({ where: { userId } }),
        prisma.careerPreference.findUnique({ where: { userId } }),
      ]);

      // Known skill vocabulary: what the user declared, plus technologies they
      // attached to projects. Text mining only looks for these, never for
      // arbitrary nouns, which keeps evidence deterministic.
      const knownSkillNames = [...new Set([
        ...skills.map((skill) => skill.name),
        ...projects.flatMap((project) => project.technologies.map((tech) => tech.name)),
        ...experience.flatMap((role) => role.technologies ?? []),
      ])];

      const aggregated = {
        userId,
        displayName: user?.displayName ?? null,
        profile,
        education,
        skills,
        projects,
        experience,
        certifications,
        publications,
        achievements,
        githubRepositories,
        preferences,
        knownSkillNames,
        knownSkillKeys: new Set(knownSkillNames.map(canonicalSkillKey).filter(Boolean)),
      };

      return {
        ...aggregated,
        evidenceIndex: buildEvidenceIndex(aggregated),
        // Exposed so callers can mine extra text without re-deriving it.
        extractSkillMentions: (text) => extractSkillMentions(text, knownSkillNames),
      };
    },
  });
}

// A stable digest of everything that can influence a score. Two runs with the
// same fingerprint and the same job must produce the same score.
export function profileFingerprint(profile) {
  const material = JSON.stringify({
    skills: (profile.skills ?? []).map((skill) => [skill.id, skill.name, skill.level]).sort(),
    projects: (profile.projects ?? []).map((project) => [
      project.id,
      project.name,
      project.status,
      (project.technologies ?? []).map((tech) => tech.name).sort(),
      (project.contributions ?? []).map((item) => item.description),
    ]),
    experience: (profile.experience ?? []).map((role) => [
      role.id, role.position, role.organization, role.technologies, role.responsibilities,
    ]),
    education: (profile.education ?? []).map((entry) => [entry.id, entry.degree, entry.fieldOfStudy, entry.specialization]),
    certifications: (profile.certifications ?? []).map((cert) => [cert.id, cert.name]),
    publications: (profile.publications ?? []).map((pub) => [pub.id, pub.title]),
    github: (profile.githubRepositories ?? []).map((repo) => [repo.id, repo.userConfirmedAt ? 'confirmed' : 'unconfirmed']),
    preferences: profile.preferences
      ? [profile.preferences.desiredRoles, profile.preferences.workMode, profile.preferences.engagementType, profile.preferences.preferredLocations]
      : null,
  });
  return digest(material);
}

export function jobFingerprint(job) {
  return digest(JSON.stringify([
    job.id, job.title, job.department, job.location, job.employmentType, job.workMode,
    job.description ?? '', job.requirements ?? [], job.responsibilities ?? [],
  ]));
}

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}
