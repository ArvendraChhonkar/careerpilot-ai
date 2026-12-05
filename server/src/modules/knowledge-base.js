
import { createProfilesModule } from './profiles/index.js';
import { createEducationModule } from './education/index.js';
import { createSkillsModule } from './skills/index.js';
import { createProjectsModule } from './projects/index.js';
import { createExperienceModule } from './experience/index.js';
import { createAchievementsModule } from './achievements/index.js';
import { createCertificationsModule } from './certifications/index.js';
import { createPublicationsModule } from './publications/index.js';
import { createPreferencesModule } from './preferences/index.js';
import { createDocumentsModule } from './documents/index.js';
import { createGitHubModule } from './github/index.js';
import { normalizeSkillName, skillNameKey } from './skills/skills.validation.js';

// Reads the counts profile completion needs. Each count is scoped by userId, so
// one user's completion score can never reflect another user's data.
function createKnowledgeSnapshot({ prisma }) {
  return async function knowledgeSnapshot(userId) {
    const [
      profile,
      educationCount,
      skillCount,
      projectCount,
      experienceCount,
      preferences,
      resumeDocumentCount,
    ] = await prisma.$transaction([
      prisma.userProfile.findUnique({ where: { userId }, select: { headline: true, location: true } }),
      prisma.education.count({ where: { userId } }),
      prisma.skill.count({ where: { userId } }),
      prisma.project.count({ where: { userId } }),
      prisma.experience.count({ where: { userId } }),
      prisma.careerPreference.findUnique({
        where: { userId },
        select: { desiredRoles: true, preferredTechnologies: true },
      }),
      prisma.document.count({ where: { userId, kind: 'RESUME' } }),
    ]);

    return {
      hasProfile: Boolean(profile),
      headline: profile?.headline ?? null,
      location: profile?.location ?? null,
      educationCount,
      skillCount,
      projectCount,
      experienceCount,
      hasPreferences: Boolean(preferences),
      desiredRoleCount: preferences?.desiredRoles.length ?? 0,
      preferredTechnologyCount: preferences?.preferredTechnologies.length ?? 0,
      resumeDocumentCount,
    };
  };
}

// Composes every knowledge-base module once. Each router applies
// authentication internally, so mounting a router is enough to protect it.
export function createKnowledgeBaseModule({
  prisma,
  storage,
  githubClient,
  rateLimiters,
  logger,
}) {
  const knowledgeSnapshot = createKnowledgeSnapshot({ prisma });
  const limiters = rateLimiters ?? { documents: undefined, github: undefined };

  return Object.freeze({
    knowledgeSnapshot,
    profiles: createProfilesModule({ prisma, knowledgeSnapshot }),
    education: createEducationModule({ prisma }),
    skills: createSkillsModule({ prisma, normalizeName: normalizeSkillName, nameKey: skillNameKey }),
    projects: createProjectsModule({ prisma }),
    experience: createExperienceModule({ prisma }),
    achievements: createAchievementsModule({ prisma }),
    certifications: createCertificationsModule({ prisma }),
    publications: createPublicationsModule({ prisma }),
    preferences: createPreferencesModule({ prisma }),
    documents: createDocumentsModule({ prisma, storage, logger }),
    github: createGitHubModule({ prisma, client: githubClient }),
    limiters,
  });
}
