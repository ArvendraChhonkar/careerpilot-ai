import { z } from 'zod';
import { optionalDateField, optionalText, optionalUrlField, requiredText } from '../shared/validation-fields.js';

const baseShape = {
  name: requiredText(200),
  issuingOrganization: requiredText(200),
  issueDate: optionalDateField,
  expiryDate: optionalDateField,
  credentialId: optionalText(200),
  credentialUrl: optionalUrlField,
};

export function assertCertificationDates({ issueDate, expiryDate }) {
  if (issueDate && expiryDate && expiryDate < issueDate) {
    return { path: 'expiryDate', message: 'Expiry date must not be before the issue date' };
  }
  return null;
}

export const createCertificationSchema = z.object(baseShape).strip();
export const updateCertificationSchema = z.object(baseShape).partial().strip();
