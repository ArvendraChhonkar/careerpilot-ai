// Source adapters turn Phase 3 records into uniform knowledge records:
//   { sourceType, sourceId, title, content, metadata }
//
// Deliberate exclusions, applied in every adapter:
//   - phone numbers and contact details (never embedded),
//   - password hashes, tokens, settings and storage keys (never selected),
//   - documents that are not PROCESSED (nothing to index yet).
//
// `metadata.origin` records whether a fact was entered by the user, imported
// from GitHub, or read out of a document, so an answer can be cited honestly.

const ORIGIN = Object.freeze({
  USER_ENTERED: 'USER_ENTERED',
  GITHUB_IMPORT: 'GITHUB_IMPORT',
  DOCUMENT_EXTRACTION: 'DOCUMENT_EXTRACTION',
});

function joinLine(label, value) {
  if (value === null || value === undefined || value === '') return null;
  return `${label}: ${value}`;
}

function compact(lines) {
  return lines.filter(Boolean).join('\n');
}

function dateOnly(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

export function createProfileSource({ prisma }) {
  return {
    sourceType: 'PROFILE',
    async collect(userId) {
      const [profile, user] = await Promise.all([
        prisma.userProfile.findUnique({ where: { userId } }),
        prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }),
      ]);
      if (!profile) return [];

      const content = compact([
        `Name: ${user?.displayName ?? ''}`,
        joinLine('Headline', profile.headline),
        joinLine('Location', profile.location),
        joinLine('Bio', profile.bio),
        joinLine('Portfolio', profile.portfolioUrl),
        joinLine('GitHub', profile.githubUrl),
        joinLine('LinkedIn', profile.linkedinUrl),
        joinLine('Website', profile.websiteUrl),
      ]);
      if (!content) return [];

      return [{
        sourceType: 'PROFILE',
        sourceId: profile.id,
        title: profile.headline ?? `Profile of ${user?.displayName ?? 'user'}`,
        content,
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'profile' },
      }];
    },
  };
}

export function createEducationSource({ prisma }) {
  return {
    sourceType: 'EDUCATION',
    async collect(userId) {
      const rows = await prisma.education.findMany({ where: { userId }, orderBy: { startDate: 'desc' } });
      return rows.map((row) => ({
        sourceType: 'EDUCATION',
        sourceId: row.id,
        title: `${row.degree} at ${row.institution}`,
        content: compact([
          `Institution: ${row.institution}`,
          `Degree: ${row.degree}`,
          joinLine('Field of study', row.fieldOfStudy),
          joinLine('Specialization', row.specialization),
          joinLine('From', dateOnly(row.startDate)),
          row.isCurrent ? 'Ongoing' : joinLine('To', dateOnly(row.endDate)),
          row.gradeType ? `${row.gradeType}: ${row.gradeValue ?? ''}` : null,
          joinLine('Description', row.description),
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'education' },
      }));
    },
  };
}

export function createSkillsSource({ prisma }) {
  return {
    sourceType: 'SKILL',
    async collect(userId) {
      const rows = await prisma.skill.findMany({ where: { userId }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
      // Skills are grouped into one record per category: individually tiny
      // records make poor chunks and waste embedding calls.
      const byCategory = new Map();
      for (const row of rows) {
        const list = byCategory.get(row.category) ?? [];
        list.push(row);
        byCategory.set(row.category, list);
      }
      return [...byCategory.entries()].map(([category, skills]) => ({
        sourceType: 'SKILL',
        // Use the first skill's id as a stable anchor for this category record.
        sourceId: skills[0].id,
        title: `Skills — ${category.toLowerCase().replace(/_/g, ' ')}`,
        content: compact([
          `Category: ${category}`,
          ...skills.map((skill) => compact([
            `- ${skill.name} (${skill.level})${skill.yearsOfExperience ? `, ${skill.yearsOfExperience} years` : ''}`,
            skill.description ? `  ${skill.description}` : null,
          ])),
        ]),
        metadata: {
          origin: ORIGIN.USER_ENTERED,
          section: 'skills',
          category,
          skillIds: skills.map((skill) => skill.id),
        },
      }));
    },
  };
}

export function createProjectsSource({ prisma }) {
  return {
    sourceType: 'PROJECT',
    async collect(userId) {
      const rows = await prisma.project.findMany({
        where: { userId },
        include: { technologies: true, achievements: true, contributions: true },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((row) => ({
        sourceType: 'PROJECT',
        sourceId: row.id,
        title: row.name,
        content: compact([
          `Project: ${row.name}`,
          joinLine('Role', row.role),
          joinLine('Status', row.status),
          joinLine('Summary', row.shortDescription),
          joinLine('Problem', row.problemStatement),
          joinLine('Approach', row.technicalApproach),
          joinLine('Description', row.detailedDescription),
          row.technologies.length > 0 ? `Technologies: ${row.technologies.map((tech) => tech.name).join(', ')}` : null,
          joinLine('Measurable results', row.measurableResults),
          row.contributions.length > 0
            ? `User contributions:\n${row.contributions.map((item) => `- ${item.description}`).join('\n')}`
            : null,
          row.achievements.length > 0
            ? `Achievements stated by the user:\n${row.achievements.map((item) => `- ${item.title}${item.description ? `: ${item.description}` : ''}`).join('\n')}`
            : null,
          joinLine('From', dateOnly(row.startDate)),
          joinLine('To', dateOnly(row.endDate)),
        ]),
        metadata: {
          origin: ORIGIN.USER_ENTERED,
          section: 'projects',
          technologies: row.technologies.map((tech) => tech.name),
        },
      }));
    },
  };
}

export function createExperienceSource({ prisma }) {
  return {
    sourceType: 'EXPERIENCE',
    async collect(userId) {
      const rows = await prisma.experience.findMany({ where: { userId }, orderBy: { startDate: 'desc' } });
      return rows.map((row) => ({
        sourceType: 'EXPERIENCE',
        sourceId: row.id,
        title: `${row.position} at ${row.organization}`,
        content: compact([
          `Organization: ${row.organization}`,
          `Position: ${row.position}`,
          joinLine('Type', row.type),
          joinLine('Location', row.location),
          joinLine('From', dateOnly(row.startDate)),
          row.isCurrent ? 'Current role' : joinLine('To', dateOnly(row.endDate)),
          joinLine('Description', row.description),
          row.responsibilities.length > 0
            ? `Responsibilities:\n${row.responsibilities.map((item) => `- ${item}`).join('\n')}`
            : null,
          row.achievements.length > 0
            ? `Achievements stated by the user:\n${row.achievements.map((item) => `- ${item}`).join('\n')}`
            : null,
          row.technologies.length > 0 ? `Technologies: ${row.technologies.join(', ')}` : null,
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'experience' },
      }));
    },
  };
}

export function createAchievementsSource({ prisma }) {
  return {
    sourceType: 'ACHIEVEMENT',
    async collect(userId) {
      const rows = await prisma.achievement.findMany({ where: { userId }, orderBy: { achievedOn: 'desc' } });
      return rows.map((row) => ({
        sourceType: 'ACHIEVEMENT',
        sourceId: row.id,
        title: row.title,
        content: compact([
          `Achievement: ${row.title}`,
          joinLine('Issued by', row.issuingOrganization),
          joinLine('Date', dateOnly(row.achievedOn)),
          joinLine('Details', row.description),
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'achievements' },
      }));
    },
  };
}

export function createCertificationsSource({ prisma }) {
  return {
    sourceType: 'CERTIFICATION',
    async collect(userId) {
      const rows = await prisma.certification.findMany({ where: { userId }, orderBy: { issueDate: 'desc' } });
      return rows.map((row) => ({
        sourceType: 'CERTIFICATION',
        sourceId: row.id,
        title: row.name,
        content: compact([
          `Certification: ${row.name}`,
          `Issuer: ${row.issuingOrganization}`,
          joinLine('Issued', dateOnly(row.issueDate)),
          joinLine('Expires', dateOnly(row.expiryDate)),
          joinLine('Credential ID', row.credentialId),
          joinLine('Credential URL', row.credentialUrl),
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'certifications' },
      }));
    },
  };
}

export function createPublicationsSource({ prisma }) {
  return {
    sourceType: 'PUBLICATION',
    async collect(userId) {
      const rows = await prisma.publication.findMany({
        where: { userId },
        include: { authors: { orderBy: { position: 'asc' } } },
        orderBy: { publishedOn: 'desc' },
      });
      return rows.map((row) => ({
        sourceType: 'PUBLICATION',
        sourceId: row.id,
        title: row.title,
        content: compact([
          `Publication: ${row.title}`,
          joinLine('Venue', row.venue),
          joinLine('Published', dateOnly(row.publishedOn)),
          row.authors.length > 0 ? `Authors: ${row.authors.map((author) => author.name).join(', ')}` : null,
          joinLine('Abstract', row.abstract),
          joinLine('DOI or URL', row.doiOrUrl),
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'publications' },
      }));
    },
  };
}

export function createPreferencesSource({ prisma }) {
  return {
    sourceType: 'PREFERENCE',
    async collect(userId) {
      const row = await prisma.careerPreference.findUnique({ where: { userId } });
      if (!row) return [];
      const list = (values) => (values?.length ? values.join(', ') : null);

      return [{
        sourceType: 'PREFERENCE',
        sourceId: row.id,
        title: 'Career preferences',
        content: compact([
          'Career preferences',
          joinLine('Interested domains', list(row.interestedDomains)),
          joinLine('Desired roles', list(row.desiredRoles)),
          joinLine('Engagement type', row.engagementType),
          joinLine('Preferred locations', list(row.preferredLocations)),
          joinLine('Work mode', row.workMode),
          row.minimumCompensation ? `Minimum compensation: ${row.minimumCompensation} ${row.currency ?? ''}`.trim() : null,
          joinLine('Company size', row.companySize),
          joinLine('Funding stage', row.fundingStage),
          joinLine('Preferred technologies', list(row.preferredTechnologies)),
        ]),
        metadata: { origin: ORIGIN.USER_ENTERED, section: 'preferences' },
      }];
    },
  };
}

export function createDocumentsSource({ prisma }) {
  return {
    sourceType: 'DOCUMENT',
    async collect(userId) {
      // Only PROCESSED documents are indexed; a FAILED or still-processing
      // extraction has no reliable text to search.
      const rows = await prisma.document.findMany({
        where: { userId, status: 'PROCESSED' },
        select: { id: true, originalName: true, kind: true, extractedText: true },
        orderBy: { createdAt: 'desc' },
      });
      return rows
        .filter((row) => typeof row.extractedText === 'string' && row.extractedText.trim().length > 0)
        .map((row) => ({
          sourceType: 'DOCUMENT',
          sourceId: row.id,
          title: row.originalName,
          // The storage key and any path are deliberately not included.
          content: row.extractedText,
          metadata: {
            origin: ORIGIN.DOCUMENT_EXTRACTION,
            section: 'documents',
            kind: row.kind,
            // Extracted text is not verified profile data; citations say so.
            verified: false,
          },
        }));
    },
  };
}

export function createGitHubSource({ prisma }) {
  return {
    sourceType: 'GITHUB_REPOSITORY',
    async collect(userId) {
      const rows = await prisma.gitHubRepository.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } });
      return rows.map((row) => ({
        sourceType: 'GITHUB_REPOSITORY',
        sourceId: row.id,
        title: row.fullName,
        content: compact([
          `Repository: ${row.fullName}`,
          joinLine('Description', row.description),
          joinLine('URL', row.htmlUrl),
          row.languages.length > 0 ? `Languages: ${row.languages.join(', ')}` : null,
          row.topics.length > 0 ? `Topics: ${row.topics.join(', ')}` : null,
          `Stars: ${row.stars}, Forks: ${row.forks}`,
          // Only user-confirmed claims are described as the user's own work;
          // repository metadata alone is not evidence of contribution.
          row.userConfirmedAt
            ? compact([joinLine('Confirmed role', row.userRole), joinLine('Confirmed contributions', row.contributions)])
            : 'The user has not confirmed their role or contributions in this repository.',
          row.readme ? `README excerpt:\n${row.readme.slice(0, 4000)}` : null,
        ]),
        metadata: {
          origin: ORIGIN.GITHUB_IMPORT,
          section: 'github',
          userConfirmed: Boolean(row.userConfirmedAt),
        },
      }));
    },
  };
}

// Order matters: profile first so an answer tends to have identity context.
export function createSourceAdapters({ prisma }) {
  return [
    createProfileSource({ prisma }),
    createEducationSource({ prisma }),
    createSkillsSource({ prisma }),
    createProjectsSource({ prisma }),
    createExperienceSource({ prisma }),
    createAchievementsSource({ prisma }),
    createCertificationsSource({ prisma }),
    createPublicationsSource({ prisma }),
    createPreferencesSource({ prisma }),
    createDocumentsSource({ prisma }),
    createGitHubSource({ prisma }),
  ];
}
