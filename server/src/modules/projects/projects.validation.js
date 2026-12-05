import { z } from 'zod';
import { optionalDateField, optionalText, optionalUrlField, paginationQuery, requiredText } from '../shared/validation-fields.js';
import { skillCategories } from '../skills/skills.validation.js';

const statuses = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED'];
const visibilities = ['PRIVATE', 'PUBLIC'];

const technology = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(skillCategories).optional(),
}).strip();

// Achievements and contributions are user-stated facts with their own rows so a
// later AI layer can read them without touching free-form generated prose.
const achievement = z.object({
  title: requiredText(200),
  description: optionalText(2000),
}).strip();

const contribution = z.object({
  description: requiredText(2000),
}).strip();

const baseShape = {
  name: requiredText(160),
  shortDescription: optionalText(300),
  detailedDescription: optionalText(8000),
  problemStatement: optionalText(4000),
  technicalApproach: optionalText(4000),
  repositoryUrl: optionalUrlField,
  demoUrl: optionalUrlField,
  startDate: optionalDateField,
  endDate: optionalDateField,
  role: optionalText(160),
  measurableResults: optionalText(4000),
  status: z.enum(statuses).optional(),
  visibility: z.enum(visibilities).optional(),
  technologies: z.array(technology).max(40).optional(),
  achievements: z.array(achievement).max(50).optional(),
  contributions: z.array(contribution).max(50).optional(),
};

export function assertProjectDates({ startDate, endDate }) {
  if (startDate && endDate && endDate < startDate) {
    return { path: 'endDate', message: 'End date must not be before the start date' };
  }
  return null;
}

// Listing filters: status, visibility, case-insensitive name search, plus the
// shared pagination fields (page/pageSize with defaults and bounds).
export const projectQuerySchema = z.object({
  status: z.enum(statuses).optional(),
  visibility: z.enum(visibilities).optional(),
  search: z.string().trim().min(1).max(80).optional(),
}).extend(paginationQuery.shape);

export const createProjectSchema = z.object(baseShape).strip();
export const updateProjectSchema = z.object(baseShape).partial().strip();
