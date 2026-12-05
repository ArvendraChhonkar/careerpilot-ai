import { computeProfileCompletion } from '../../utils/profile-completion.js';

export function createProfilesService({ repository, knowledgeSnapshot }) {
  return Object.freeze({
    async get(userId) {
      return repository.findByUserId(userId);
    },

    // Only the validated, allow-listed fields reach the repository.
    async save(userId, input) {
      const data = {};
      for (const [key, value] of Object.entries(input)) {
        if (value !== undefined) data[key] = value;
      }
      return repository.upsert(userId, data);
    },

    async completion(userId) {
      const snapshot = await knowledgeSnapshot(userId);
      return computeProfileCompletion(snapshot);
    },
  });
}
