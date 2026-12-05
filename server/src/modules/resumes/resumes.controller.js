import { HttpError } from '../../utils/http-errors.js';
import { extractTemplateZip } from './import/zip-importer.js';

// HTTP layer. Every handler resolves the caller's identity from req.user and
// never accepts a user id from the request.

function toTemplateResponse(template) {
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    templateType: template.templateType,
    mainFile: template.mainFile,
    placeholders: template.placeholders,
    isBuiltIn: template.isBuiltIn,
    // A built-in is readable by everyone but editable by nobody.
    editable: !template.isBuiltIn,
    updatedAt: template.updatedAt,
  };
}

function toGenerationResponse(generation, { includeContent = false } = {}) {
  return {
    id: generation.id,
    jobId: generation.jobId,
    jobMatchId: generation.jobMatchId,
    templateId: generation.templateId,
    status: generation.status,
    provider: generation.provider,
    model: generation.model,
    qualityReport: generation.qualityReport ?? null,
    algorithmVersion: generation.algorithmVersion,
    promptVersion: generation.promptVersion,
    approvedAt: generation.approvedAt,
    createdAt: generation.createdAt,
    updatedAt: generation.updatedAt,
    lastErrorCode: generation.lastErrorCode,
    ...(generation.job ? { job: { id: generation.job.id, title: generation.job.title } } : {}),
    ...(includeContent ? { content: generation.approvedContent ?? generation.content } : {}),
  };
}

function toVersionResponse(version) {
  return {
    id: version.id,
    generationId: version.generationId,
    versionNumber: version.versionNumber,
    pageCount: version.pageCount,
    compilationStatus: version.compilationStatus,
    compilationError: version.compilationError,
    createdAt: version.createdAt,
    // Storage keys are intentionally absent: download goes through the API.
    hasPdf: Boolean(version.pdfStorageKey),
    hasLatex: Boolean(version.latexStorageKey),
  };
}

export function createResumeController({ resumeService, templateManager, repository, compiler }) {
  const notFound = (message = 'Not found.') => new HttpError(404, 'NOT_FOUND', message);

  // Template validation failures are client errors (the user's LaTeX), not
  // server faults, so they are translated to a 400 with the specific code.
  async function createCustomTemplate(input) {
    try {
      return await templateManager.createCustom(input);
    } catch (error) {
      if (String(error?.code ?? '').startsWith('TEMPLATE_')) {
        throw new HttpError(400, error.code, error.message, { details: error.details });
      }
      if (error?.code === 'P2002') {
        throw new HttpError(409, 'TEMPLATE_NAME_EXISTS', 'You already have a template with that name.');
      }
      throw error;
    }
  }

  async function requireGeneration(userId, id) {
    const generation = await resumeService.findGeneration(userId, id);
    if (!generation) throw notFound('Resume generation not found.');
    return generation;
  }

  return Object.freeze({
    // --- templates -----------------------------------------------------

    listTemplates: async (req, res) => {
      const templates = await templateManager.list(req.user.id);
      res.status(200).json({ success: true, data: templates.map(toTemplateResponse) });
    },

    getTemplate: async (req, res) => {
      const template = await repository.findTemplate(req.user.id, req.params.id);
      if (!template) throw notFound('Resume template not found.');
      res.status(200).json({ success: true, data: toTemplateResponse(template) });
    },

    createTemplate: async (req, res) => {
      const template = await createCustomTemplate({
        userId: req.user.id,
        name: req.body.name,
        description: req.body.description,
        source: req.body.source,
      });
      res.status(201).json({ success: true, data: toTemplateResponse(template) });
    },

    // Accepts either a raw .tex upload or a .zip containing the .tex and assets.
    importTemplate: async (req, res) => {
      if (!req.file) throw new HttpError(400, 'VALIDATION_ERROR', 'Upload a .tex or .zip template file.');

      const originalName = String(req.file.originalname ?? '').toLowerCase();
      let source;
      let mainFile = req.body.mainFile || 'resume.tex';

      if (originalName.endsWith('.zip')) {
        let extracted;
        try {
          extracted = extractTemplateZip(req.file.buffer, { mainFile: req.body.mainFile });
        } catch (error) {
          throw new HttpError(400, 'INVALID_TEMPLATE_ARCHIVE', error.message);
        }
        source = extracted.mainSource;
        mainFile = extracted.mainFile;
      } else if (originalName.endsWith('.tex')) {
        source = req.file.buffer.toString('utf8');
      } else {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Only .tex and .zip template files are supported.');
      }

      const template = await createCustomTemplate({
        userId: req.user.id,
        name: req.body.name,
        description: req.body.description,
        source,
        mainFile,
      });

      res.status(201).json({ success: true, data: toTemplateResponse(template) });
    },

    duplicateTemplate: async (req, res) => {
      const template = await templateManager.duplicate({
        userId: req.user.id,
        templateId: req.params.id,
        name: req.body.name,
      });
      res.status(201).json({ success: true, data: toTemplateResponse(template) });
    },

    updateTemplate: async (req, res) => {
      const template = await templateManager.update(req.user.id, req.params.id, req.body);
      if (!template) throw new HttpError(403, 'FORBIDDEN', 'Built-in templates cannot be modified.');
      res.status(200).json({ success: true, data: toTemplateResponse(template) });
    },

    deleteTemplate: async (req, res) => {
      const removed = await templateManager.remove(req.user.id, req.params.id);
      if (!removed) throw new HttpError(403, 'FORBIDDEN', 'Built-in templates cannot be deleted.');
      res.status(204).end();
    },

    // --- generation ----------------------------------------------------

    generate: async (req, res) => {
      const generation = await resumeService.queueGeneration({
        userId: req.user.id,
        jobId: req.body.jobId,
        jobMatchId: req.body.jobMatchId,
        templateId: req.body.templateId,
        options: req.body.options,
      });
      res.status(202).json({ success: true, data: { id: generation.id, status: generation.status } });
    },

    listGenerations: async (req, res) => {
      const { page, pageSize } = req.validatedQuery;
      const { items, total } = await resumeService.listGenerations(req.user.id, { skip: (page - 1) * pageSize, take: pageSize });
      res.status(200).json({
        success: true,
        items: items.map((item) => toGenerationResponse(item)),
        pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)), hasNextPage: page * pageSize < total },
      });
    },

    getGeneration: async (req, res) => {
      const generation = await requireGeneration(req.user.id, req.params.id);
      res.status(200).json({ success: true, data: toGenerationResponse(generation, { includeContent: true }) });
    },

    cancelGeneration: async (req, res) => {
      const generation = await resumeService.requestCancel(req.user.id, req.params.id);
      if (!generation) throw notFound('Resume generation not found.');
      res.status(200).json({ success: true, data: toGenerationResponse(generation) });
    },

    getContent: async (req, res) => {
      res.status(200).json({ success: true, data: await resumeService.getContent(req.user.id, req.params.id) });
    },

    updateContent: async (req, res) => {
      const updated = await resumeService.updateContent(req.user.id, req.params.id, req.body.content);
      res.status(200).json({ success: true, data: toGenerationResponse(updated, { includeContent: true }) });
    },

    approve: async (req, res) => {
      const approved = await resumeService.approve(req.user.id, req.params.id);
      res.status(200).json({ success: true, data: toGenerationResponse(approved) });
    },

    regenerate: async (req, res) => {
      const generation = await resumeService.regenerate(req.user.id, req.params.id, req.body?.options ?? {});
      res.status(202).json({ success: true, data: toGenerationResponse(generation) });
    },

    compile: async (req, res) => {
      const result = await resumeService.compile(req.user.id, req.params.id);
      res.status(201).json({ success: true, data: result });
    },

    compilerStatus: async (_req, res) => {
      // Reported so a client can tell "not installed" from "your resume failed".
      res.status(200).json({ success: true, data: { available: await compiler.isAvailable(), executable: compiler.executable } });
    },

    // --- versions -------------------------------------------------------

    listVersions: async (req, res) => {
      const versions = await resumeService.listVersions(req.user.id, req.params.id);
      if (versions.length === 0) {
        // Distinguish "no versions yet" from "not your generation".
        await requireGeneration(req.user.id, req.params.id);
      }
      res.status(200).json({ success: true, data: versions.map(toVersionResponse) });
    },

    getVersion: async (req, res) => {
      const version = await resumeService.findVersion(req.user.id, req.params.id);
      if (!version) throw notFound('Resume version not found.');
      res.status(200).json({ success: true, data: toVersionResponse(version) });
    },

    downloadPdf: async (req, res) => {
      const version = await resumeService.findVersion(req.user.id, req.params.id);
      if (!version?.pdfStorageKey) throw notFound('No PDF is available for this version.');
      const buffer = await repository.downloadVersionFile(version.pdfStorageKey);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="resume-v${version.versionNumber}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).end(buffer);
    },

    downloadLatex: async (req, res) => {
      const version = await resumeService.findVersion(req.user.id, req.params.id);
      if (!version?.latexStorageKey) throw notFound('No LaTeX source is available for this version.');
      const buffer = await repository.downloadVersionFile(version.latexStorageKey);
      res.setHeader('Content-Type', 'application/x-tex; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="resume-v${version.versionNumber}.tex"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).end(buffer);
    },
  });
}
