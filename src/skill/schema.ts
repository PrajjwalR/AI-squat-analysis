// Zod schema for skill/squat-standards.yaml.
// The skill is validated when it is loaded, so a typo in the YAML fails loudly
// instead of silently changing the assessment.
import { z } from 'zod';

const sourceSchema = z.object({
  section: z.string(),
  figures: z.array(z.string()).default([]),
  pages: z.array(z.number().int()).default([]),
});

// Numbers in `document` come from the text; numbers in `app_assumption` do not.
const ruleSchema = z.object({
  type: z.enum(['min', 'max', 'max_abs', 'target', 'range']),
  document: z
    .object({
      description: z.string(),
      threshold: z.number().optional(),
      target: z.number().optional(),
    })
    .loose(),
  app_assumption: z
    .object({
      description: z.string(),
      tolerance: z.number().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      patella_offset: z.number().optional(),
      uncertainty_band: z.number().optional(),
    })
    .loose()
    .optional(),
});

const feedbackSchema = z.object({
  meets: z.string(),
  does_not_meet: z.string().optional(),
  too_high: z.string().optional(),
  too_low: z.string().optional(),
  cannot_assess: z.string(),
});

const assessableCriterionSchema = z.object({
  id: z.string(),
  name: z.string(),
  source: sourceSchema,
  quote: z.string(),
  side_view: z.enum(['assessable', 'partial']),
  phase: z.enum(['bottom', 'whole_rep', 'early_ascent']),
  metric: z.string(),
  /** Horizontal measurements/angles that an angled camera distorts. */
  needs_true_side_view: z.boolean().default(false),
  rule: ruleSchema,
  feedback: feedbackSchema,
});

const notAssessableCriterionSchema = z.object({
  id: z.string(),
  name: z.string(),
  source: sourceSchema,
  quote: z.string(),
  side_view: z.literal('not_assessable'),
  reason: z.string(),
});

export const criterionSchema = z.discriminatedUnion('side_view', [
  assessableCriterionSchema.extend({ side_view: z.literal('assessable') }),
  assessableCriterionSchema.extend({ side_view: z.literal('partial') }),
  notAssessableCriterionSchema,
]);

export const skillSchema = z.object({
  skill: z.string(),
  version: z.number(),
  document: z.string(),
  document_scope: z.string(),
  criteria: z.array(criterionSchema).min(1),
});

export type Skill = z.infer<typeof skillSchema>;
export type Criterion = z.infer<typeof criterionSchema>;
export type AssessableCriterion = Extract<Criterion, { side_view: 'assessable' | 'partial' }>;
export type Rule = AssessableCriterion['rule'];

export function isAssessable(c: Criterion): c is AssessableCriterion {
  return c.side_view !== 'not_assessable';
}

export function formatSource(c: Pick<Criterion, 'source'>): string {
  const parts = [c.source.section];
  if (c.source.figures.length) parts.push(c.source.figures.join(', '));
  if (c.source.pages.length) parts.push(`ref. p. ${c.source.pages.join(', ')}`);
  return parts.join(' · ');
}
