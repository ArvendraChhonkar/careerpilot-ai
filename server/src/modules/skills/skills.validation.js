import { z } from 'zod';
import { optionalText } from '../shared/validation-fields.js';

export const skillCategories = [
  'PROGRAMMING_LANGUAGE', 'FRAMEWORK', 'LIBRARY', 'DATABASE',
  'MACHINE_LEARNING', 'MATHEMATICS', 'TOOL', 'SOFT_SKILL', 'OTHER',
];
export const proficiencyLevels = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'];

const baseShape = {
  name: z.string().trim().min(1).max(80),
  category: z.enum(skillCategories).optional(),
  level: z.enum(proficiencyLevels).optional(),
  yearsOfExperience: z.number().int().min(0).max(80).nullable().optional(),
  description: optionalText(2000),
  // A user cannot self-verify; the field is server-owned.
};

// Skill names are stored in their display form, but the case-insensitive key is
// what the unique index checks, so "Node.js" and "node.js" cannot both exist
// for one user.
export function normalizeSkillName(name) {
  return name.trim().replace(/\s+/g, ' ');
}

export function skillNameKey(name) {
  return normalizeSkillName(name).toLowerCase();
}

export const createSkillSchema = z.object(baseShape).strip();
export const updateSkillSchema = z.object(baseShape).partial().strip();
