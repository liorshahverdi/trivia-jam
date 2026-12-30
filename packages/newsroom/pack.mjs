import { createHash } from 'node:crypto';
import { refreshCurrentEventsJson } from '../tools/src/current-events-static.ts';
import { readBlocklist } from '../tools/src/writer.ts';
import { previewSchema } from './schema.mjs';

// Reuse the existing validator, source support, answer rotation and deduper.
// The only writer is in memory: CI never edits a checked-in question bank.
export async function buildPack(items, articles, now = new Date(), blocked = readBlocklist()) {
  const rows = [];
  const today = Date.parse(now.toISOString().slice(0, 10));
  const reports = new Map(articles.map((a) => [a.url, a]));
  for (const { draft, coverage } of previewSchema.parse(items)) {
    const age = today - Date.parse(draft.eventDate);
    if (age < 0 || age >= 7 * 86400000) continue;
    const { question, options, correctIndex, difficulty } = draft;
    const answer = options[correctIndex].toLowerCase();
    const source = coverage
      .filter((a) => a.supportsDetail)
      .map((a) => reports.get(a.url))
      .find((a) => a && `${a.title} ${a.summary}`.toLowerCase().includes(answer));
    if (!source) continue;
    const id =
      'current-events-dynamic-' +
      createHash('sha256').update(question.trim().toLowerCase()).digest('hex').slice(0, 20);
    if (blocked.has(id)) continue;
    rows.push({
      id,
      category: 'current-events',
      question,
      options,
      correctIndex,
      difficulty,
      sourceUrl: source.url,
      publishedAt: source.publishedAt,
    });
  }
  let pack = [];
  await refreshCurrentEventsJson({
    now,
    minDynamicQuestions: 1,
    readExisting: () => [],
    blocklist: blocked,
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
  return pack;
}
