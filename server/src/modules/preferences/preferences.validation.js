import { z } from 'zod';
import { stringList } from '../shared/validation-fields.js';

const engagementTypes = ['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'RESEARCH', 'EITHER'];
const workModes = ['ONSITE', 'HYBRID', 'REMOTE', 'FLEXIBLE'];
const companySizes = ['STARTUP', 'SMALL', 'MEDIUM', 'LARGE', 'ENTERPRISE'];
const fundingStages = ['BOOTSTRAPPED', 'PRE_SEED', 'SEED', 'SERIES_A', 'SERIES_B', 'SERIES_C_PLUS', 'PUBLIC', 'ANY'];

export const preferencesSchema = z.object({
  interestedDomains: stringList(80, 30),
  desiredRoles: stringList(120, 30),
  engagementType: z.enum(engagementTypes).optional(),
  preferredLocations: stringList(120, 30),
  workMode: z.enum(workModes).optional(),
  minimumCompensation: z.number().int().min(0).max(100_000_000).nullable().optional(),
  // ISO 4217 code; stored only alongside a minimum figure.
  currency: z.string().trim().toUpperCase().length(3).nullable().optional(),
  companySize: z.enum(companySizes).optional(),
  fundingStage: z.enum(fundingStages).optional(),
  preferredTechnologies: stringList(80, 50),
}).strip();

export function assertPreferenceCompensation({ minimumCompensation, currency }) {
  if (minimumCompensation !== null && minimumCompensation !== undefined && !currency) {
    return { path: 'currency', message: 'Provide a currency with a minimum compensation' };
  }
  return null;
}
