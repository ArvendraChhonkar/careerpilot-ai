import {
  buildExplanationSystemPrompt,
  buildExplanationUserPrompt,
  explanationJsonSchema,
  explanationSchema,
  mapExplanationCitations,
} from './explanation.prompt.js';

// Produces human-readable prose for a match whose score is already computed.
//
// The score is never touched here. If the AI is unavailable, misconfigured or
// returns something unusable, a deterministic explanation built from the score
// breakdown is returned instead, so a match always has an explanation.
export function createExplanationService({ aiService, settingsService, logger, task = 'MATCH_EXPLANATION' }) {
  return Object.freeze({
    // Deterministic fallback: composed from the computed breakdown, so it is
    // always available and always consistent with the numbers shown.
    deterministicExplanation({ match, job }) {
      const strengths = (match.matchedSkills ?? []).slice(0, 5).map((skill) => ({
        title: skill.name,
        explanation: `Evidenced by your ${String(skill.evidenceType).toLowerCase().replace(/_/g, ' ')}${skill.sourceLabel ? ` (${skill.sourceLabel})` : ''}.`,
        sourceLabels: [],
      }));

      const notEvidenced = (match.notEvidencedSkills ?? []).map((skill) => skill.name).slice(0, 8);

      const summary = match.dataSufficient === false
        ? 'There is not enough information in your profile to score this role. Add skills, projects or education and re-run matching.'
        : `This role scores ${match.matchScore}/100 (${String(match.matchBand).toLowerCase()}) for your recorded profile.`
          + (match.notEvidencedSkills?.length
            ? ` ${match.notEvidencedSkills.length} requirement(s) are not evidenced in your profile.`
            : '');

      return {
        summary,
        strengths,
        notEvidenced,
        recommendations: notEvidenced.length > 0
          ? [`If you have experience with ${notEvidenced.slice(0, 3).join(', ')}, add it to your profile and re-run matching.`]
          : [],
        generatedBy: 'DETERMINISTIC',
      };
    },

    async explain({ userId, match, job, evidenceItems, useAi = true, profile }) {
      const fallback = this.deterministicExplanation({ match, job });
      if (!useAi || !aiService || !settingsService) {
        return { ...fallback, citations: [] };
      }

      try {
        const settings = await settingsService.consentFor(userId);
        const result = await aiService.generateStructured({
          task,
          settings,
          systemPrompt: buildExplanationSystemPrompt(),
          userPrompt: buildExplanationUserPrompt({
            job,
            score: match.matchScore,
            band: match.matchBand,
            confidence: match.matchConfidence,
            eligibility: match.eligibilityStatus,
            matchedSkills: match.matchedSkills ?? [],
            notEvidenced: match.notEvidencedSkills ?? [],
            evidenceItems,
          }),
          schema: explanationJsonSchema,
          zodSchema: explanationSchema,
          temperature: 0.2,
        });

        const citations = mapExplanationCitations(result.data.strengths, evidenceItems);

        // The model must not have altered the score; it is not asked for one,
        // but any mention of a different number is dropped from prose.
        const realProjectNames = (profile?.projects ?? []).map((project) => project.name);
        const realExperienceNames = (profile?.experience ?? []).map((role) => `${role.position} ${role.organization}`);
        const knownSkills = (profile?.skills ?? []).map((skill) => skill.name);

        const summary = removeFabricatedProjectClaims(
          stripScoreClaims(result.data.summary, match.matchScore),
          { allowedNames: [...realProjectNames, ...realExperienceNames], knownSkills },
        );

        return {
          summary,
          strengths: result.data.strengths,
          notEvidenced: result.data.notEvidenced,
          recommendations: result.data.recommendations,
          citations,
          generatedBy: result.provider ?? 'AI',
        };
      } catch (error) {
        logger?.warn({ errorCode: error?.code ?? 'EXPLANATION_FAILED' }, 'Match explanation fell back to deterministic text');
        return { ...fallback, citations: [] };
      }
    },
  });
}

// Removes any score-like claim from model prose that disagrees with the computed
// score. The number shown to a user always comes from the algorithm.
export function stripScoreClaims(text, computedScore) {
  const value = String(text ?? '');
  return value.replace(/(\d{1,3})\s*\/\s*100/g, (match, digits) => (
    Number(digits) === computedScore ? match : `${computedScore}/100`
  ));
}

// A model can name a project it was never given, and such a claim reads as
// fact. Only sentences that attribute a NAMED project to the user ("your
// MedicalPatchNet project") are checked; generic phrasing is left alone.
//
// `allowedNames` is every project/experience name in the user's real records.
export function removeFabricatedProjectClaims(text, { allowedNames = [], knownSkills = [] } = {}) {
  const sentences = String(text ?? '').split(/(?<=[.!?])\s+/);
  const allowed = new Set([
    ...allowedNames.map((name) => String(name).toLowerCase()),
    // A skill name is never a fabricated project, even in Title Case.
    ...knownSkills.map((name) => String(name).toLowerCase()),
  ]);
  const known = new Set(allowedNames.map((name) => String(name).toLowerCase()));

  const kept = sentences.filter((sentence) => {
    // "your <Something> project|experience|work"
    const claim = sentence.match(/\byour\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*)*)\s+(?:project|experience|work|internship)\b/i);
    if (!claim) return true;

    const named = claim[1].toLowerCase();
    // A real record, or a skill, is fine.
    if (allowed.has(named)) return true;
    // If it names a known project, keep it.
    if ([...known].some((name) => named.includes(name))) return true;
    // Otherwise the sentence asserts a record the user does not have.
    return false;
  });

  return kept.join(' ').trim();
}
