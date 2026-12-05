import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTemplate, validateTemplate } from './rendering/template-renderer.js';
import { findForbiddenCommands } from './rendering/latex-escaping.js';

// Template management: built-in templates are files shipped with the server;
// custom ones live in private storage, always owned by exactly one user.

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Built-ins are declared here so they can be seeded without shipping them in
// the database, and so their content is reviewable in source control.
export const BUILT_IN_TEMPLATES = Object.freeze([
  {
    slug: 'ats-minimal',
    name: 'ATS Minimal',
    description: 'Single-column, plain headings, no graphics. Safe for automated screening.',
    file: path.join(HERE, 'templates', 'ats-minimal.tex'),
    mainFile: 'resume.tex',
  },
]);

export function createTemplateManager({ repository, storage, logger }) {
  async function readBuiltIn(template) {
    const definition = BUILT_IN_TEMPLATES.find((entry) => entry.slug === template.name.toLowerCase().replace(/\s+/g, '-'))
      ?? BUILT_IN_TEMPLATES[0];
    return readFile(definition.file, 'utf8');
  }

  return Object.freeze({
    // Seeds built-in template rows once, so a fresh database has something to
    // choose from without a manual step.
    async ensureBuiltIns() {
      for (const definition of BUILT_IN_TEMPLATES) {
        const existing = await repository.findBuiltInTemplate();
        if (existing) return existing;
        const source = await readFile(definition.file, 'utf8');
        const analysis = validateTemplate(source);
        await repository.createTemplate({
          userId: null,
          name: definition.name,
          description: definition.description,
          templateType: 'BUILT_IN',
          sourceStorageKey: null,
          mainFile: definition.mainFile,
          placeholders: analysis.placeholders,
          isBuiltIn: true,
          isActive: true,
        });
      }
      return repository.findBuiltInTemplate();
    },

    async list(userId) {
      return repository.listTemplates(userId);
    },

    // Resolves the LaTeX source for a template the caller may use.
    async load(templateId, userId) {
      const template = await repository.findTemplate(userId, templateId);
      if (!template) throw Object.assign(new Error('Template not found'), { code: 'TEMPLATE_NOT_FOUND' });

      const source = template.isBuiltIn
        ? await readBuiltIn(template)
        : (await storage.download(template.sourceStorageKey)).toString('utf8');

      return { ...template, source };
    },

    // Header values come from the user's own profile row.
    async loadHeader(userId) {
      const profile = await repository.findProfileForHeader(userId);
      return {
        name: profile?.displayName ?? '',
        email: profile?.email ?? '',
        phone: profile?.phone ?? null,
        location: profile?.location ?? null,
        linkedinUrl: profile?.linkedinUrl ?? null,
        githubUrl: profile?.githubUrl ?? null,
        websiteUrl: profile?.websiteUrl ?? null,
        portfolioUrl: profile?.portfolioUrl ?? null,
      };
    },

    // A custom template is validated before storage: unknown placeholders,
    // duplicated section placeholders and forbidden commands all fail here.
    async createCustom({ userId, name, description, source, mainFile = 'resume.tex' }) {
      const analysis = validateTemplate(source);
      const { storageKey } = await storage.upload(Buffer.from(source, 'utf8'), { extension: 'tex' });

      return repository.createTemplate({
        userId,
        name,
        description: description ?? null,
        templateType: 'CUSTOM',
        sourceStorageKey: storageKey,
        mainFile,
        placeholders: analysis.placeholders,
        isBuiltIn: false,
        isActive: true,
      });
    },

    // Duplicating a built-in gives the user an editable copy.
    async duplicate({ userId, templateId, name }) {
      const source = await this.load(templateId, userId);
      return this.createCustom({ userId, name, description: source.description, source: source.source });
    },

    async update(userId, id, { name, description }) {
      const data = {};
      if (name !== undefined) data.name = name;
      if (description !== undefined) data.description = description;
      return repository.updateTemplate(userId, id, data);
    },

    async remove(userId, id) {
      const removed = await repository.deleteTemplate(userId, id);
      if (removed?.sourceStorageKey) {
        await storage.delete(removed.sourceStorageKey).catch((error) => {
          logger?.warn({ errorName: error?.name }, 'Orphaned template file could not be removed');
        });
      }
      return removed;
    },

    // Validates a template without storing it, so the UI can preview problems.
    inspect(source) {
      const analysis = analyzeTemplate(source);
      return { ...analysis, forbidden: findForbiddenCommands(source) };
    },
  });
}
