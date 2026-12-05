import { z } from 'zod';
import { optionalDateField, optionalText, requiredText, stringList } from '../shared/validation-fields.js';

const experienceTypes = ['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'RESEARCH', 'FREELANCE', 'VOLUNTEERING', 'OTHER'];

const baseShape = {
  organization: requiredText(200),
  position: requiredText(160),
  type: z.enum(experienceTypes).optional(),
  location: optionalText(120),
  startDate: optionalDateField,
  endDate: optionalDateField,
  isCurrent: z.boolean().optional(),
  description: optionalText(4000),
  responsibilities: stringList(500),
  achievements: stringList(500),
  technologies: stringList(80),
};

export function assertExperienceDates({ startDate, endDate, isCurrent }) {
  if (startDate && endDate && endDate < startDate) {
    return { path: 'endDate', message: 'End date must not be before the start date' };
  }
  if (isCurrent && endDate) {
    return { path: 'endDate', message: 'A current role cannot have an end date' };
  }
  return null;
}

export const createExperienceSchema = z.object(baseShape).strip();
export const updateExperienceSchema = z.object(baseShape).partial().strip();
