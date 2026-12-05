import { escapeLatex, renderLink, isSafeUrl } from './latex-escaping.js';

// Section renderers. Each takes validated, user-owned content and returns LaTeX
// with every piece of user text escaped. Empty sections render as '' so a
// template never shows a heading with nothing beneath it.

function bullets(items) {
  const lines = (items ?? [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .map((item) => `  \\item ${escapeLatex(item)}`);
  if (lines.length === 0) return '';
  return ['\\begin{itemize}', ...lines, '\\end{itemize}'].join('\n');
}

function section(title, body) {
  if (!String(body ?? '').trim()) return '';
  return `\\section*{${escapeLatex(title)}}\n${body}`;
}

export function renderEducationSection(education = []) {
  const entries = education.map((entry) => {
    const heading = [entry.degree, entry.fieldOfStudy].filter(Boolean).map(escapeLatex).join(', ');
    const institution = escapeLatex(entry.institution ?? '');
    const dates = [entry.startDate, entry.endDate].filter(Boolean)
      .map((date) => escapeLatex(String(date).slice(0, 10)))
      .join(' -- ');

    const lines = [`\\textbf{${institution}}${heading ? ` --- ${heading}` : ''} \\hfill ${dates}`];
    if (entry.gradeValue) lines.push(`\\textit{${escapeLatex(`${entry.gradeType ?? ''}: ${entry.gradeValue}`.trim())}}`);
    if (entry.specialization) lines.push(escapeLatex(entry.specialization));
    return lines.join('\\\\\n');
  });

  return section('Education', entries.join('\n\\vspace{4pt}\n'));
}

export function renderSkillsSection(skillGroups = []) {
  const rows = skillGroups
    .filter((group) => (group.items ?? []).length > 0)
    .map((group) => `\\textbf{${escapeLatex(group.category)}}: ${group.items.map(escapeLatex).join(', ')}`);
  return section('Technical Skills', rows.join('\\\\\n'));
}

export function renderProjectsSection(projects = []) {
  const blocks = projects.map((project) => {
    const lines = [`\\textbf{${escapeLatex(project.title)}}`];
    if ((project.technologies ?? []).length > 0) {
      lines[0] += ` \\hfill \\textit{${project.technologies.map(escapeLatex).join(', ')}}`;
    }
    const list = bullets(project.bullets?.map((bullet) => bullet.content));
    if (list) lines.push(list);
    return lines.join('\n');
  });
  return section('Projects', blocks.join('\n\\vspace{6pt}\n'));
}

export function renderExperienceSection(experience = []) {
  const blocks = experience.map((role) => {
    const heading = `\\textbf{${escapeLatex(role.position)}} --- ${escapeLatex(role.organization)}`;
    const dates = [role.startDate, role.endDate].filter(Boolean)
      .map((date) => escapeLatex(String(date).slice(0, 10)))
      .join(' -- ');
    const lines = [`${heading} \\hfill ${dates}`];
    const list = bullets(role.bullets?.map((bullet) => bullet.content));
    if (list) lines.push(list);
    return lines.join('\n');
  });
  return section('Experience', blocks.join('\n\\vspace{6pt}\n'));
}

export function renderCertificationsSection(certifications = []) {
  if (certifications.length === 0) return '';
  const items = certifications.map((cert) => {
    const parts = [escapeLatex(cert.name)];
    if (cert.issuingOrganization) parts.push(escapeLatex(cert.issuingOrganization));
    if (cert.issueDate) parts.push(escapeLatex(String(cert.issueDate).slice(0, 10)));
    return parts.join(', ');
  });
  return section('Certifications', bullets(items));
}

export function renderPublicationsSection(publications = []) {
  if (publications.length === 0) return '';
  const items = publications.map((publication) => {
    const parts = [escapeLatex(publication.title)];
    if (publication.venue) parts.push(`\\textit{${escapeLatex(publication.venue)}}`);
    if (publication.publishedOn) parts.push(escapeLatex(String(publication.publishedOn).slice(0, 10)));
    let line = parts.join(', ');
    if (isSafeUrl(publication.doiOrUrl)) line += ` \\href{${publication.doiOrUrl}}{link}`;
    return line;
  });
  return section('Publications', bullets(items));
}

export function renderAchievementsSection(achievements = []) {
  if (achievements.length === 0) return '';
  const items = achievements.map((achievement) => {
    const parts = [escapeLatex(achievement.title)];
    if (achievement.issuingOrganization) parts.push(`(${escapeLatex(achievement.issuingOrganization)})`);
    return parts.join(' ');
  });
  return section('Achievements', bullets(items));
}

// Builds the full placeholder value map for one resume.
export function buildTemplateValues({ header, content }) {
  return {
    NAME: escapeLatex(header.name),
    EMAIL: escapeLatex(header.email),
    PHONE: escapeLatex(header.phone),
    LOCATION: escapeLatex(header.location),
    LINKEDIN: isSafeUrl(header.linkedinUrl) ? renderLink('LinkedIn', header.linkedinUrl) : '',
    GITHUB: isSafeUrl(header.githubUrl) ? renderLink('GitHub', header.githubUrl) : '',
    WEBSITE: isSafeUrl(header.websiteUrl) ? renderLink('Website', header.websiteUrl) : '',
    PORTFOLIO: isSafeUrl(header.portfolioUrl) ? renderLink('Portfolio', header.portfolioUrl) : '',
    // Contact line joins only the values that exist, avoiding "• •" gaps.
    CONTACT_LINE: [header.email, header.phone, header.location].filter(Boolean).map(escapeLatex).join(' \\textbullet{} '),
    LINK_LINE: [
      isSafeUrl(header.linkedinUrl) ? renderLink('LinkedIn', header.linkedinUrl) : '',
      isSafeUrl(header.githubUrl) ? renderLink('GitHub', header.githubUrl) : '',
      isSafeUrl(header.websiteUrl) ? renderLink('Website', header.websiteUrl) : '',
      !isSafeUrl(header.websiteUrl) && isSafeUrl(header.portfolioUrl) ? renderLink('Portfolio', header.portfolioUrl) : '',
    ].filter(Boolean).join(' \\textbullet{} '),
    SUMMARY: escapeLatex(content.professionalSummary?.content ?? ''),
    EDUCATION_SECTION: renderEducationSection(content.education),
    SKILLS_SECTION: renderSkillsSection(content.skills),
    PROJECTS_SECTION: renderProjectsSection(content.projects),
    EXPERIENCE_SECTION: renderExperienceSection(content.experience),
    CERTIFICATIONS_SECTION: renderCertificationsSection(content.certifications),
    PUBLICATIONS_SECTION: renderPublicationsSection(content.publications),
    ACHIEVEMENTS_SECTION: renderAchievementsSection(content.achievements),
  };
}
