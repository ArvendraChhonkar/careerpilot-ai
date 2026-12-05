import { greenhouseProvider } from './greenhouse.provider.js';
import { leverProvider } from './lever.provider.js';
import { ashbyProvider } from './ashby.provider.js';

// Provider registry. Detection reads the careers URL; fetching is delegated to
// the provider object, so a new ATS is a new file plus one line here.
const PROVIDERS = new Map([
  ['GREENHOUSE', greenhouseProvider],
  ['LEVER', leverProvider],
  ['ASHBY', ashbyProvider],
]);

export function getATSProvider(name) {
  return PROVIDERS.get(String(name ?? '').toUpperCase()) ?? null;
}

export function listATSProviders() {
  return [...PROVIDERS.keys()];
}

// Returns { name, boardToken } for the first provider that recognises the URL.
// A plain company careers page returns null and falls through to generic
// extraction.
export function detectATS(url) {
  for (const provider of PROVIDERS.values()) {
    const detected = provider.detectFromUrl(url);
    if (detected?.boardToken) return { name: provider.name, boardToken: detected.boardToken };
  }
  return null;
}

export { greenhouseProvider, leverProvider, ashbyProvider };
