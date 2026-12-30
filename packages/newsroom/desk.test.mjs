import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAccess } from './editor.mjs';
import { runDesk } from './desk.mjs';
import { rank } from './scout.mjs';
import { previewSchema } from './schema.mjs';
import { buildPack } from './pack.mjs';

test('OpenAI preflight checks the exact configured model and never falls back', async () => {
  const env = { NEWS_BASE_URL: 'https://api.openai.com/v1', NEWS_API_KEY: 'test', NEWS_MODEL: '6.2-sol' };
  const urls = [];
  await assert.rejects(
    checkAccess(env, async (url) => {
      urls.push(url);
      return { ok: false, status: 404 };
    }),
    /Cannot verify access/,
  );
  assert.deepEqual(urls, ['https://api.openai.com/v1/models/6.2-sol']);
});

const now = new Date('2026-01-10T12:00Z');
const articles = ['national', 'broadcast', 'world', 'business', 'national', 'world'].map((segment, i) => ({
  title: `City rail expansion opens central station ${i}`,
  summary: 'The new rail station opened today.',
  outlet: `Outlet ${i}`,
  origin: `Reporter ${i}`,
  segment,
  publishedAt: now.toISOString(),
  url: `https://example.org/${i}`,
}));
const clusters = rank(articles.slice(0, 4), now);
const draft = {
  story: 'Opening',
  topic: 'Transit',
  round: 'Headlines',
  eventDate: '2026-01-10',
  question: 'What opened in the central district of the city?',
  options: ['Rail station', 'Bus depot', 'Ferry terminal', 'Airport terminal'],
  correctIndex: 0,
  difficulty: 'easy',
  explanation: 'A rail station opened.',
};
const responses = [
  { assignments: [{ id: 0, query: 'central station rail' }] },
  { sources: [0, 1, 2, 3, 4, 5], development: 'A rail station opened.' },
  draft,
  {
    answer: 0,
    detail: [0, 1].map((index) => ({ index, evidence: 'rail station opened' })),
    reason: 'Corroborated',
  },
  { keep: [0] },
];
const run = (answers, options = {}) =>
  runDesk({ clusters, articles, now, limit: 5, ask: async () => answers.shift(), ...options });

test('desk researches a near miss, corroborates, writes, blind checks and assembles only a preview', async () => {
  const result = await run([...responses]);
  assert.equal(result.calls, 5);
  assert.equal(previewSchema.parse(result.pack).length, 1);
  const pack = await buildPack(result.pack, articles, now);
  assert.equal(pack.length, 1);
  assert.equal(pack[0].options[pack[0].correctIndex], 'Rail station');
  assert.deepEqual(await buildPack(result.pack, articles, now, new Set([pack[0].id])), []);
  assert.deepEqual(await buildPack(result.pack, articles, new Date('2026-01-17')), []);
  assert.deepEqual(
    await buildPack(
      result.pack,
      articles.map((a) => ({ ...a, summary: '' })),
      now,
    ),
    [],
  );
});
test('agents cannot manufacture coverage or force a vetoed story through', async () => {
  const weak = await run([responses[0], { sources: [0, 1, 2, 3, 3], development: 'Opened' }]);
  assert.equal(weak.pack.length, 0);
  assert.equal(weak.calls, 2);
  assert.equal((await run([...responses.slice(0, 4), { keep: [] }])).pack.length, 0);
});
test('desk skips known stories and reserves the final editorial call', async () => {
  const { pack } = await run([...responses]);
  const next = await run([{ keep: [0] }], { prior: pack });
  assert.equal(next.calls, 1);
  assert.equal(next.pack.length, 1);
  await assert.rejects(run([], { limit: 4 }), /budget/);
});
