import { z } from 'zod';

export const PROVIDER_MODES = ['LOCAL', 'CLOUD', 'AUTO'];

// Defaults keep everything local. Turning on cloud processing is a separate
// decision from allowing cloud fallback, and both are opt-in.
export const DEFAULT_AI_SETTINGS = Object.freeze({
  preferredProvider: 'LOCAL',
  allowCloudProcessing: false,
  allowCloudFallback: false,
});

export const updateAISettingsSchema = z.object({
  preferredProvider: z.enum(PROVIDER_MODES).optional(),
  allowCloudProcessing: z.boolean().optional(),
  allowCloudFallback: z.boolean().optional(),
}).strip();

export function createAISettingsRepository({ prisma }) {
  return Object.freeze({
    async find(userId) {
      return prisma.aIUserSettings.findUnique({ where: { userId } });
    },

    // Missing rows read as the privacy-preserving defaults; a row is only
    // written when the user actually changes something.
    async findOrDefaults(userId) {
      const row = await prisma.aIUserSettings.findUnique({ where: { userId } });
      return row ?? { userId, ...DEFAULT_AI_SETTINGS, isDefault: true };
    },

    async upsert(userId, data) {
      return prisma.aIUserSettings.upsert({
        where: { userId },
        create: { userId, ...DEFAULT_AI_SETTINGS, ...data },
        update: data,
      });
    },
  });
}

export function createAISettingsService({ repository, config }) {
  return Object.freeze({
    async get(userId) {
      const settings = await repository.findOrDefaults(userId);
      return {
        preferredProvider: settings.preferredProvider,
        // Reported separately: a user may have consented while the operator has
        // not enabled cloud support at all.
        allowCloudProcessing: settings.allowCloudProcessing,
        allowCloudFallback: settings.allowCloudFallback,
        cloudAvailableOnServer: Boolean(config.ai.cloudEnabled && config.ai.geminiApiKey),
        updatedAt: settings.updatedAt ?? null,
      };
    },

    async update(userId, input) {
      const data = {};
      if (input.preferredProvider !== undefined) data.preferredProvider = input.preferredProvider;
      if (input.allowCloudProcessing !== undefined) data.allowCloudProcessing = input.allowCloudProcessing;
      if (input.allowCloudFallback !== undefined) data.allowCloudFallback = input.allowCloudFallback;
      // Fallback without processing consent would be contradictory, so it is
      // impossible to store that state.
      if (data.allowCloudFallback === true && data.allowCloudProcessing === undefined) {
        const current = await repository.findOrDefaults(userId);
        if (!current.allowCloudProcessing) data.allowCloudProcessing = true;
      }

      const saved = await repository.upsert(userId, data);
      return {
        preferredProvider: saved.preferredProvider,
        allowCloudProcessing: saved.allowCloudProcessing,
        allowCloudFallback: saved.allowCloudFallback,
        cloudAvailableOnServer: Boolean(config.ai.cloudEnabled && config.ai.geminiApiKey),
        updatedAt: saved.updatedAt,
      };
    },

    // What the gateway needs: booleans, never the raw row.
    async consentFor(userId) {
      const settings = await repository.findOrDefaults(userId);
      return {
        preferredProvider: settings.preferredProvider,
        allowCloudProcessing: Boolean(settings.allowCloudProcessing),
        allowCloudFallback: Boolean(settings.allowCloudFallback),
      };
    },
  });
}
