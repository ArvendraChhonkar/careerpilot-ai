import { z } from 'zod';
import { optionalDateField, optionalText, optionalUrlField, requiredText } from '../shared/validation-fields.js';

const baseShape = {
  title: requiredText(200),
  description: optionalText(4000),
  issuingOrganization: optionalText(200),
  achievedOn: optionalDateField,
  url: optionalUrlField,
};

export const createAchievementSchema = z.object(baseShape).strip();
export const updateAchievementSchema = z.object(baseShape).partial().strip();
