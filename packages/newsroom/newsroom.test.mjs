import test from 'node:test';
import assert from 'node:assert/strict';
import { rank } from './scout.mjs';
import { isSafeArticleForTrivia } from '../tools/src/current-events-static.ts';
import { candidate } from './editor.mjs';
import { modelClient } from './local-model.mjs';
import { previewSchema } from './schema.mjs';

const now = new Date('2026-01-10T10:00:00Z');
const items = ['world', 'broadcast', 'national', 'national', 'culture'].map((segment, i) => ({
  title: `Museum unveils giant mechanical singing kettle exhibit ${i}`,
  summary: `Museum news ${i}`,
  outlet: `Paper ${i}`,
  origin: `Desk ${i}`,
  segment,
  url: `https://example.org/${i}`,
  publishedAt: now.toISOString(),
}));
const draft = {
  story: 'Kettle',
  topic: 'culture',
  round: 'They did what?',
  eventDate: '2026-01-10',
  question: 'What sang?',
  options: ['Kettle', 'Lamp', 'Bench', 'Cake'],
  correctIndex: 0,
  difficulty: 'easy',
  explanation: 'The kettle sang.',
};
const cluster = rank(items, now)[0];
const detail = [0, 1].map((index) => ({ index, evidence: 'singing kettle' }));
const ask = async (_, data) => {
  if (!data.draft) return draft;
  assert.ok(!('correctIndex' in data.draft) && !('explanation' in data.draft));
  return { answer: 0, detail, reason: 'Supported' };
};

test('coverage gates reject narrow audiences, wire copies, duplicate URLs and stale reports', () => {
  assert.ok(cluster.eligible);
  for (const articles of [
    items.slice(0, 2),
    items.map((a) => ({ ...a, origin: 'AP' })),
    items.map((a) => ({ ...a, byline: 'same reporter' })),
    items.map((a) => ({ ...a, title: 'Identical headline repeated on wire' })),
    items.map((a) => ({ ...a, segment: 'sports' })),
    items.map((a) => ({ ...a, url: items[0].url })),
  ]) {
    assert.ok(!rank(articles, now).some((c) => c.eligible));
  }
  assert.deepEqual(rank(items, new Date('2026-01-17T10:00:00Z')), []);
});
test('prominent three-outlet stories may qualify, but one wire and niche coverage cannot', () => {
  const trio = items.slice(0, 3).map((a, i) => ({ ...a, origin: i === 0 ? 'wire' : 'other' }));
  assert.ok(rank(trio, now)[0].eligible);
  assert.ok(
    !rank(
      trio.map((a) => ({ ...a, origin: 'wire' })),
      now,
    )[0].eligible,
  );
  assert.ok(!rank([...trio.slice(0, 2), items[4]], now)[0].eligible);
  assert.ok(rank([...items.slice(0, 3), items[4]], now)[0].eligible);
});

test('neutral political and diplomatic developments are eligible, tragedies remain excluded', () => {
  for (const title of [
    'Trump announces new trade policy',
    'Ukraine and Russia agree to ceasefire talks',
    'Iran sanctions lifted in trade agreement',
  ])
    assert.equal(isSafeArticleForTrivia({ title }), true);
  for (const title of ['Earthquake kills dozens', 'School shooting', 'Emergency evacuation orders'])
    assert.equal(isSafeArticleForTrivia({ title }), false);
});

test('preview enforces unique stories and independent detail evidence', async () => {
  const item = await candidate(cluster, ask, now);
  assert.equal(item.approvedBy, '');
  assert.throws(() => previewSchema.parse([item, item]));
  item.coverage[0].supportsDetail = false;
  assert.throws(() => previewSchema.parse([item]));
});
test('blind reviewer can select exact indexed excerpts without transcribing them', async () => {
  const solve = (passages) =>
    candidate(
      cluster,
      async (_, data) => {
        if (!data.draft) return draft;
        assert.equal(data.articles[0].passages[0], items[0].title);
        return {
          answer: 0,
          detail: passages.map((passage, index) => ({ index, passage })),
          reason: 'Supported',
        };
      },
      now,
    );
  const item = await solve([0, 0]);
  assert.deepEqual(
    item.reviewEvidence,
    [0, 1].map((index) => ({ index, evidence: items[index].title })),
  );
  await assert.rejects(solve([0, 999]), /missing evidence/);
});

test('reject invented citations, recycled events and repeat citations', async () => {
  const bad = async (detail) =>
    candidate(cluster, async (_, data) => (data.draft ? { answer: 0, detail, reason: 'ok' } : draft), now);
  await assert.rejects(
    bad([detail[0], { index: 1, evidence: 'a completely invented quotation' }]),
    /missing evidence/,
  );
  await assert.rejects(bad([detail[0], detail[0]]), /Insufficient/);
  await assert.rejects(
    candidate(cluster, async () => ({ ...draft, eventDate: '2025-01-10' }), now),
    /weekly window/,
  );
});
test('reject mismatched keys and repeated answer choices', async () => {
  await assert.rejects(
    candidate(cluster, async (_, data) => (data.draft ? { answer: 1, detail, reason: 'other' } : draft), now),
    /disagrees/,
  );
  await assert.rejects(
    candidate(cluster, async () => ({ ...draft, options: ['One', 'one', 'two', 'three'] }), now),
  );
});
test('no default spend; hard limit counts failed calls too', async () => {
  assert.throws(() => modelClient({}));
  let calls = 0;
  const client = modelClient(
    { NEWS_MAX_CALLS: '2', NEWS_BASE_URL: 'http://127.0.0.1:8080/v1', NEWS_MODEL: 'test' },
    async () => {
      calls++;
      return { ok: false, status: 429 };
    },
  );
  await assert.rejects(client('task', {}), /429/);
  await assert.rejects(client('task', {}), /429/);
  await assert.rejects(client('task', {}), /budget/);
  assert.equal(calls, 2);
});
