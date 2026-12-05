// The compact view of a resume context that is safe to send to a model.
//
// It deliberately contains no ids beyond the project and experience ids a
// bullet must reference, and none of the user's other records.

export function buildModelContext(context) {
  return {
    job: {
      title: context.job.title,
      employmentType: context.job.employmentType,
      location: context.job.location,
      // Truncated so a long posting cannot crowd out the records.
      description: (context.job.description ?? '').slice(0, 3000),
    },
    requirements: {
      requiredSkills: context.requirements.requiredSkills.map((skill) => skill.name),
      preferredSkills: context.requirements.preferredSkills.map((skill) => skill.name),
    },
    projects: context.chosenProjects.map((project) => ({
      id: project.id,
      name: project.name,
      description: project.shortDescription,
      technologies: (project.technologies ?? []).map((tech) => tech.name),
      contributions: (project.contributions ?? []).map((item) => item.description),
      achievements: (project.achievements ?? []).map((item) => item.title),
    })),
    experience: context.selectedExperience.map((role) => ({
      id: role.id,
      position: role.position,
      organization: role.organization,
      responsibilities: role.responsibilities ?? [],
      technologies: role.technologies ?? [],
    })),
    skills: context.skillGroups.map((group) => ({ category: group.category, items: group.items })),
    headline: context.profile.profile?.headline ?? null,
    education: context.education.map((entry) => ({ degree: entry.degree, fieldOfStudy: entry.fieldOfStudy })),
  };
}
