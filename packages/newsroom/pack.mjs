import { createHash } from 'node:crypto';
import {
  refreshCurrentEventsJson,
  validateStaticCurrentEventQuestion,
} from '../tools/src/current-events-static.ts';
import { readBlocklist } from '../tools/src/writer.ts';
import { previewSchema } from './schema.mjs';

// Reuse the existing validator, source support, answer rotation and deduper.
// The only writer is in memory: CI never edits a checked-in question bank.
export async function buildPack(items, articles, now = new Date(), blocked = readBlocklist(), excluded = []) {
  const rows = [];
  const reviewedExcerpts = new Map();
  const today = Date.parse(now.toISOString().slice(0, 10));
  const reports = new Map(articles.map((a) => [a.url, a]));
  for (const { draft, coverage, reviewEvidence, audienceApproved } of previewSchema.parse(items)) {
    const age = today - Date.parse(draft.eventDate);
    const reject = (reason) => excluded.push({ story: draft.story, reason });
    if (age < 0 || age >= 7 * 86400000) {
      reject('Event outside the weekly window');
      continue;
    }
    const { question, options, correctIndex, difficulty } = draft;
    const cited = coverage.flatMap((a, index) => {
      if (!a.supportsDetail) return [];
      const report = reports.get(a.url);
      if (!report || report.outlet !== a.outlet) return [];
      const quote = reviewEvidence?.find(
        (c) =>
          c.index === index && (report.title.includes(c.evidence) || report.summary.includes(c.evidence)),
      );
      return quote ? [{ source: report, excerpt: quote.evidence, origin: a.origin }] : [];
    });
    if (!audienceApproved || new Set(cited.map((c) => c.origin)).size < 2) {
      reject('Missing audience approval or two independent verified excerpts');
      continue;
    }
    const { source, excerpt } = cited[0];
    const id =
      'current-events-dynamic-' +
      createHash('sha256').update(question.trim().toLowerCase()).digest('hex').slice(0, 20);
    if (blocked.has(id)) {
      reject('Question is blocklisted');
      continue;
    }
    const row = {
      id,
      category: 'current-events',
      question,
      options,
      correctIndex,
      difficulty,
      sourceUrl: source.url,
      publishedAt: source.publishedAt,
    };
    const check = validateStaticCurrentEventQuestion(row, now, 7);
    if (!check.valid) reject(check.reason);
    else {
      reviewedExcerpts.set(id, excerpt);
      rows.push(row);
    }
  }
  let pack = [];
  await refreshCurrentEventsJson({
    now,
    minDynamicQuestions: 1,
    readExisting: () => [],
    blocklist: blocked,
    reviewedExcerpts,
    fetchArticles: async () =>
      articles.map(({ title, summary, url, publishedAt }) => ({
        title,
        description: summary,
        url,
        publishedAt,
      })),
    generateQuestions: async () => rows,
    writeQuestions: (questions) => {
      pack = questions;
    },
  });
  for (const row of rows) {
    if (!pack.some((q) => q.id === row.id)) {
      const { draft } = items.find((item) => item.draft.question === row.question);
      excluded.push({
        story: draft.story,
        reason: 'Duplicate question or normalized answer missing from source',
      });
    }
  }
  return pack;
}
