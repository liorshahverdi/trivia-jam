import { z } from 'zod';
import { hasReach, MIN_REACH } from './scout.mjs';

const text = (max) => z.string().trim().min(1).max(max);
export const draftSchema = z
  .object({
    story: text(120),
    topic: text(40),
    round: text(50),
    eventDate: z.iso.date(),
    question: text(250),
    options: z.array(text(100)).length(4),
    correctIndex: z.number().int().min(0).max(3),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    explanation: text(360),
  })
  .refine(
    (q) => new Set(q.options.map((o) => o.normalize('NFKC').toLowerCase())).size === 4,
    'Repeated answers',
  );

const evidence = z.object({
  outlet: text(60),
  origin: text(100),
  segment: text(40),
  publishedAt: z.iso.datetime(),
  url: z.url({ protocol: /^https$/ }),
  supportsDetail: z.boolean(),
});
export const candidateSchema = z
  .object({
    draft: draftSchema,
    coverage: z.array(evidence).min(3),
    score: z.number().min(MIN_REACH).max(100),
  })
  .superRefine(({ coverage, score }, ctx) => {
    const distinct = (key, rows = coverage) => new Set(rows.map((a) => a[key])).size;
    const detail = coverage.filter((a) => a.supportsDetail);
    if (
      distinct('url') !== coverage.length ||
      distinct('outlet') !== coverage.length ||
      !hasReach({
        score,
        outlets: coverage.length,
        origins: distinct('origin'),
        segments: distinct('segment'),
        mainstream: distinct(
          'outlet',
          coverage.filter((a) => ['national', 'broadcast', 'world'].includes(a.segment)),
        ),
      }) ||
      distinct('origin', detail) < 2 ||
      distinct('outlet', detail) < 2 ||
      distinct('url', detail) < 2
    ) {
      ctx.addIssue({ code: 'custom', message: 'Insufficient independent coverage or detail evidence' });
    }
  });
export const citations = z
  .array(z.object({ index: z.number().int().nonnegative(), evidence: z.string().trim().min(8).max(220) }))
  .min(2);
export const ROLLING_LIMIT = 40;
export const previewSchema = z
  .array(
    candidateSchema.safeExtend({
      approvedBy: z.literal(''),
      audienceApproved: z.literal(true).optional(),
      reviewEvidence: citations.optional(),
      reviewNote: z.string().max(1600).optional(),
    }),
  )
  .max(ROLLING_LIMIT)
  .refine(
    (items) =>
      new Set(items.map((i) => i.draft.story.toLowerCase())).size === items.length &&
      new Set(items.map((i) => i.draft.question.toLowerCase())).size === items.length,
    'Repeated story or question',
  );
