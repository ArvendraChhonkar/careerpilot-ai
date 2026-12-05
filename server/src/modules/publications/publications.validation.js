import { z } from 'zod';
import { optionalDateField, optionalText, optionalUrlField, requiredText, stringList } from '../shared/validation-fields.js';

const baseShape = {
  title: requiredText(300),
  abstract: optionalText(8000),
  venue: optionalText(300),
  publishedOn: optionalDateField,
  doiOrUrl: optionalUrlField,
  authors: stringList(200, 50),
};

export const createPublicationSchema = z.object(baseShape).strip();
export const updatePublicationSchema = z.object(baseShape).partial().strip();
