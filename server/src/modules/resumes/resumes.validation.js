import { z } from 'zod';

// The structured resume the AI produces and the user edits.
//
// This is the ONLY shape that reaches the renderer: the model never writes
// LaTeX. Every claim carries source references so the evidence layer can check
// it against records the user actually owns.

export const SOURCE_TYPES = [
  'USER_PROFILE', 'EDUCATION', 'SKILL', 'PROJECT', 'PROJECT_CONTRIBUTION',
  'PROJECT_ACHIEVEMENT', 'EXPERIENCE', 'CERTIFICATION', 'PUBLICATION', 'ACHIEVEMENT',
];

export const sourceReferenceSchema = z.object({
  sourceType: z.enum(SOURCE_TYPES),
  sourceId: z.string().uuid(),
});

// A sentence-size unit of content. `sourceReferences` may be empty for purely
// structural text (a summary sentence built from the profile as a whole), but
// any factual claim must carry at least one.
export const contentUnitSchema = z.object({
  content: z.string().trim().min(1).max(1200),
  sourceReferences: z.array(sourceReferenceSchema).max(10).default([]),
});

export const resumeContentSchema = z.object({
  professionalSummary: contentUnitSchema,
  skills: z.array(z.object({
    category: z.string().trim().min(1).max(80),
    items: z.array(z.string().trim().min(1).max(80)).min(1).max(40),
    sourceReferences: z.array(sourceReferenceSchema).max(40).default([]),
  })).max(12).default([]),
  projects: z.array(z.object({
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    technologies: z.array(z.string().trim().max(80)).max(20).default([]),
    bullets: z.array(contentUnitSchema).min(1).max(8),
  })).max(10).default([]),
  experience: z.array(z.object({
    experienceId: z.string().uuid(),
    position: z.string().trim().min(1).max(200),
    organization: z.string().trim().min(1).max(200),
    startDate: z.string().max(30).nullable().default(null),
    endDate: z.string().max(30).nullable().default(null),
    bullets: z.array(contentUnitSchema).max(8).default([]),
  })).max(10).default([]),
  education: z.array(z.object({
    educationId: z.string().uuid(),
    institution: z.string().trim().min(1).max(200),
    degree: z.string().trim().min(1).max(160),
    fieldOfStudy: z.string().trim().max(160).nullable().default(null),
    gradeType: z.string().trim().max(40).nullable().default(null),
    gradeValue: z.string().trim().max(40).nullable().default(null),
    startDate: z.string().max(30).nullable().default(null),
    endDate: z.string().max(30).nullable().default(null),
  })).max(6).default([]),
  certifications: z.array(z.object({
    certificationId: z.string().uuid(),
    name: z.string().trim().min(1).max(200),
    issuingOrganization: z.string().trim().max(200).nullable().default(null),
    issueDate: z.string().max(30).nullable().default(null),
  })).max(12).default([]),
  publications: z.array(z.object({
    publicationId: z.string().uuid(),
    title: z.string().trim().min(1).max(300),
    venue: z.string().trim().max(300).nullable().default(null),
    publishedOn: z.string().max(30).nullable().default(null),
    doiOrUrl: z.string().max(500).nullable().default(null),
  })).max(12).default([]),
  achievements: z.array(z.object({
    achievementId: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    issuingOrganization: z.string().trim().max(200).nullable().default(null),
  })).max(12).default([]),
}).strict();

// What the model is allowed to return: bullets and a summary, with ids it must
// take from the supplied context. Numbers and dates are NOT model-authored —
// they come from the database records during assembly.
export const generatedContentSchema = z.object({
  professionalSummary: z.string().trim().min(1).max(900),
  projectBullets: z.array(z.object({
    projectId: z.string().uuid(),
    bullets: z.array(z.string().trim().min(1).max(600)).min(1).max(6),
  })).max(10).default([]),
  experienceBullets: z.array(z.object({
    experienceId: z.string().uuid(),
    bullets: z.array(z.string().trim().min(1).max(600)).max(6).default([]),
  })).max(10).default([]),
  skillCategories: z.array(z.object({
    category: z.string().trim().min(1).max(60),
    items: z.array(z.string().trim().min(1).max(60)).min(1).max(25),
  })).max(8).default([]),
}).strict();

// JSON Schema for providers with native structured output.
export const generatedContentJsonSchema = {
  type: 'object',
  properties: {
    professionalSummary: { type: 'string' },
    projectBullets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
        },
        required: ['projectId', 'bullets'],
      },
    },
    experienceBullets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          experienceId: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
        },
        required: ['experienceId', 'bullets'],
      },
    },
    skillCategories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          items: { type: 'array', items: { type: 'string' } },
        },
        required: ['category', 'items'],
      },
    },
  },
  required: ['professionalSummary', 'projectBullets', 'experienceBullets', 'skillCategories'],
};

// Numeric and date-like patterns a resume bullet must not invent. If a claim
// contains a figure, that figure has to appear in a source record.
export const NUMERIC_CLAIM_PATTERN = /(?:\d+(?:[.,]\d+)?\s?(?:%|percent|x|ms|s|kb|mb|gb|k|m|bn|million|billion)(?![a-z])|\b\d{1,3}(?:,\d{3})+\b)/gi;
