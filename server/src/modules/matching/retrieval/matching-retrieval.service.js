// Retrieval for matching.
//
// Two modes, and the caller is always told which one ran:
//   SEMANTIC            – pgvector retrieval over the user's own chunks.
//   STRUCTURED_FALLBACK – deterministic search of the user's structured records.
//
// Semantic retrieval depends on an embedding model actually being available.
// When it is not (or indexing has never run), the structured path is used and
// the mode is reported honestly; nothing claims semantic search happened.

// Turns a job's requirements into a small number of retrieval queries. Fewer
// queries means fewer embedding calls, which matters on a small machine.
export function buildRetrievalQueries(requirements, job) {
  const queries = [];

  const requiredNames = requirements.requiredSkills.map((skill) => skill.name).slice(0, 6);
  if (requiredNames.length > 0) {
    queries.push(`projects and experience demonstrating ${requiredNames.join(', ')}`);
  }

  if (requirements.domainRequirements?.length > 0) {
    queries.push(`work related to ${requirements.domainRequirements.slice(0, 4).join(', ')}`);
  }

  if (job?.title) {
    queries.push(`evidence relevant to a ${job.title} role`);
  }

  // Deduplicate and keep the list short.
  return [...new Set(queries)].slice(0, 3);
}

// Deterministic retrieval over structured records. This is the fallback and it
// is always available: it needs no model, no index and no network.
export function structuredRetrieve({ requirements, profile, limit = 8 }) {
  const results = [];
  const concepts = [
    ...requirements.requiredSkills.map((skill) => skill.name),
    ...requirements.domainRequirements,
  ];

  for (const project of profile.projects ?? []) {
    const text = [
      project.name, project.shortDescription, project.detailedDescription,
      project.problemStatement, project.technicalApproach,
      ...(project.technologies ?? []).map((tech) => tech.name),
      ...(project.contributions ?? []).map((item) => item.description),
      ...(project.achievements ?? []).map((item) => item.title),
    ].filter(Boolean).join(' ');
    const haystack = text.toLowerCase();
    const hits = concepts.filter((concept) => haystack.includes(String(concept).toLowerCase()));
    if (hits.length === 0) continue;

    results.push({
      sourceType: 'PROJECT',
      sourceId: project.id,
      title: project.name,
      content: (project.shortDescription ?? project.detailedDescription ?? '').slice(0, 600),
      matchedConcepts: hits.slice(0, 5),
      score: hits.length,
    });
  }

  for (const role of profile.experience ?? []) {
    const text = [
      role.position, role.organization, role.description,
      ...(role.responsibilities ?? []),
      ...(role.technologies ?? []),
    ].filter(Boolean).join(' ');
    const haystack = text.toLowerCase();
    const hits = concepts.filter((concept) => haystack.includes(String(concept).toLowerCase()));
    if (hits.length === 0) continue;

    results.push({
      sourceType: 'EXPERIENCE',
      sourceId: role.id,
      title: `${role.position} at ${role.organization}`,
      content: (role.description ?? (role.responsibilities ?? []).join('; ')).slice(0, 600),
      matchedConcepts: hits.slice(0, 5),
      score: hits.length,
    });
  }

  return results
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit);
}

// Wraps optional semantic retrieval. `retrievalService` is the Phase 4 service;
// when it is absent, throws, or the user has no index, the structured path is
// used and reported as such.
export function createMatchingRetrievalService({ retrievalService, logger }) {
  return Object.freeze({
    async retrieve({ userId, requirements, profile, job, topK = 6, useRag = true }) {
      const queries = buildRetrievalQueries(requirements, job);

      if (useRag && retrievalService) {
        try {
          const gathered = [];
          for (const query of queries) {
            // userId comes from the authenticated request upstream; it is passed
            // straight through so the vector query filters on it in SQL.
            const result = await retrievalService.search({ userId, query, topK });
            if (result?.isEmptyIndex) {
              // No index for this user: fall back rather than returning nothing.
              return this.fallback({ requirements, profile, profileSummary: 'EMPTY_INDEX' });
            }
            for (const hit of result.results ?? []) gathered.push(hit);
          }

          if (gathered.length > 0) {
            return {
              retrievalMode: 'SEMANTIC',
              items: gathered.slice(0, topK),
            };
          }
          return this.fallback({ requirements, profile, profileSummary: 'NO_SEMANTIC_HITS' });
        } catch (error) {
          logger?.warn({ errorCode: error?.code ?? 'SEMANTIC_RETRIEVAL_FAILED' }, 'Semantic retrieval unavailable; using structured fallback');
          return this.fallback({ requirements, profile });
        }
      }

      return this.fallback({ requirements, profile });
    },

    fallback({ requirements, profile }) {
      return {
        retrievalMode: 'STRUCTURED_FALLBACK',
        items: structuredRetrieve({ requirements, profile }),
      };
    },
  });
}
