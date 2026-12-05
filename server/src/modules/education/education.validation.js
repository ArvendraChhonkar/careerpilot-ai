import { z } from 'zod';
import { optionalDateField, optionalText, requiredText } from '../shared/validation-fields.js';

const gradeType = z.enum(['CGPA', 'GPA', 'PERCENTAGE']);

const baseShape = {
  institution: requiredText(200),
  degree: requiredText(160),
  fieldOfStudy: optionalText(160),
  specialization: optionalText(160),
  startDate: optionalDateField,
  endDate: optionalDateField,
  isCurrent: z.boolean().optional(),
  gradeType: gradeType.nullable().optional(),
  gradeValue: optionalText(40),
  description: optionalText(4000),
};

// Called with the merged row (stored values plus the PATCH) so a partial update
// such as `{ endDate }` is still checked against the stored startDate.
export function assertEducationDates({ startDate, endDate, isCurrent }) {
  if (startDate && endDate && endDate < startDate) {
    return { path: 'endDate', message: 'End date must not be before the start date' };
  }
  if (isCurrent && endDate) {
    return { path: 'endDate', message: 'An ongoing education record cannot have an end date' };
  }
  return null;
}

export const createEducationSchema = z.object(baseShape).strip();
export const updateEducationSchema = z.object(baseShape).partial().strip();
