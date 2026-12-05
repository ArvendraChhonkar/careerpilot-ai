import { cloudNotPermitted, providerNotConfigured } from '../../providers/ai/ai-errors.js';

export const PROVIDER_MODES = Object.freeze(['LOCAL', 'CLOUD', 'AUTO']);

// Decides which generation provider may receive a request.
//
// The privacy rule is absolute: a cloud provider is only ever considered when
// the user has explicitly enabled cloud processing *and* the operator has
// enabled cloud support. A fallback to cloud additionally requires the user's
// allowCloudFallback flag. Nothing here inspects prompt content, because the
// decision must not depend on whether text "looks" sensitive.
export function createProviderSelector({ registry, config }) {
  const cloudEnabled = Boolean(config.ai.cloudEnabled && config.ai.geminiApiKey);

  function localProvider() {
    return registry.getGeneration('ollama');
  }

  function cloudProvider() {
    return cloudEnabled ? registry.getGeneration('gemini') : null;
  }

  function requireProvider(provider, name) {
    if (!provider) {
      throw providerNotConfigured(name, `The ${name} AI provider is not configured on this server.`);
    }
    return provider;
  }

  // `ordered` is the attempt list; the caller (AI service) walks it in order.
  function plan({ mode, settings }) {
    const preferred = mode ?? settings.preferredProvider ?? 'LOCAL';
    const wantsCloud = preferred === 'CLOUD';
    const cloudPermitted = Boolean(settings.allowCloudProcessing);
    const fallbackPermitted = Boolean(settings.allowCloudFallback);

    if (wantsCloud) {
      // CLOUD is an explicit request, but still requires consent.
      if (!cloudPermitted) throw cloudNotPermitted();
      const provider = requireProvider(cloudProvider(), 'gemini');
      return {
        ordered: fallbackPermitted && localProvider() ? [provider, localProvider()] : [provider],
        requiresCloudConsent: true,
      };
    }

    if (preferred === 'LOCAL') {
      const provider = requireProvider(localProvider(), 'ollama');
      if (fallbackPermitted && cloudPermitted && cloudProvider()) {
        return { ordered: [provider, cloudProvider()], requiresCloudConsent: true };
      }
      return { ordered: [provider], requiresCloudConsent: false };
    }

    // AUTO: local first when it exists, otherwise cloud if it is permitted.
    const order = [];
    if (localProvider()) order.push(localProvider());
    if (cloudPermitted && cloudProvider()) order.push(cloudProvider());
    if (order.length === 0) {
      if (!cloudPermitted) throw cloudNotPermitted();
      throw providerNotConfigured('any', 'No AI provider is available.');
    }
    return { ordered: order, requiresCloudConsent: order.some((provider) => provider.name === 'gemini') };
  }

  return Object.freeze({
    plan,
    cloudEnabled,
    isCloudProvider: (provider) => provider?.name === 'gemini',
  });
}
