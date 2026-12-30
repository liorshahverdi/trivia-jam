import test from 'node:test';
import assert from 'node:assert/strict';
import { modelClient } from './local-model.mjs';
import { runDesk } from './desk.mjs';
import { rank } from './scout.mjs';
import { previewSchema } from './schema.mjs';
import { buildPack } from './pack.mjs';

test('reject cloud endpoints and run a local adapter without network fallback', async () => {
  assert.throws(
    () => modelClient({ NEWS_MODEL: 'local', NEWS_BASE_URL: 'https://example.org/v1' }),
    /loopback/,
  );
  const ask = modelClient(
    { NEWS_MODEL: 'local', NEWS_MODEL_COMMAND: '/adapter' },
    assert.fail,
    async (command, input) => {
      assert.equal(command, '/adapter');
      assert.equal(input.model, 'local');
      assert.equal(input.messages[1].content, '{"title":"untrusted"}');
      return '{"ok":true}';
    },
  );
  assert.deepEqual(await ask('task', { title: 'untrusted' }), { ok: true });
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
const approval = (ids) => ({ scores: ids.map((id) => [id, 3, 4, 2, true]) });
const run = (answers, { ask = async () => answers.shift(), audience = approval, ...options } = {}) =>
  runDesk({
    clusters,
    articles,
    now,
    limit: 6,
    ...options,
    ask: (task, data) => (data.audience ? audience(data.audience.map((item) => item.id)) : ask(task, data)),
  });

test('every audience criterion is mandatory even for previously accepted stories', async () => {
  const { pack } = await run([...responses]);
  for (const [key, row] of [
    ['recognizable', [0, 0, 4, 2, true]],
    ['central', [0, 4, 1, 2, true]],
    ['fairOptions', [0, 4, 4, 0, true]],
    ['corroborated', [0, 4, 4, 2, false]],
  ]) {
    const result = await run([{ keep: [0] }], { prior: pack, audience: () => ({ scores: [row] }) });
    assert.equal(result.pack.length, 0);
    assert.match(result.rejected[0].reason, new RegExp(key));
  }
});

test('one event gets one assignment slot without excluding unrelated stories about the same place', async () => {
  const leads = [
    'Avalon approves landmark rail expansion',
    'How Avalon rail expansion affects commuters',
    'Avalon wins international chess tournament',
  ].map((title, i) => ({
    outlets: 4,
    score: 82,
    articles: articles.slice(0, 4).map((a) => ({ ...a, url: `${a.url}/${i}`, title, summary: '' })),
  }));
  const result = await run([], {
    clusters: leads,
    ask: async (_, data) => {
      assert.deepEqual(
        data.leads.map((l) => l.headlines[0]),
        [leads[0].articles[0].title, leads[2].articles[0].title],
      );
      return { assignments: [] };
    },
  });
  assert.equal(result.trace.find((t) => t.role === 'diversity').grouped, 1);
});

test('borderline candidate gets one rewrite, new blind solve and fresh scoring before chief', async () => {
  for (const passed of [true, false]) {
    let round = 0;
    const revised = { ...draft, question: 'What new facility opened in the city center?' };
    const result = await run([...responses.slice(0, 4), revised, responses[3], responses[4]], {
      limit: 9,
      audience: () => ({
        scores: [[0, 3, ++round === 2 && passed ? 4 : 2, 1 + (round === 2 && passed ? 1 : 0), true]],
      }),
    });
    assert.equal(round, 2);
    assert.equal(result.trace.filter((t) => t.role === 'verify').length, 2);
    assert.equal(result.pack.length, Number(passed));
    if (passed) assert.equal(result.pack[0].draft.question, revised.question);
    assert.ok(result.calls <= 9);
  }
});

test('a rewritten question cannot inherit an earlier blind approval or exceed budget', async () => {
  const borderline = () => ({ scores: [[0, 3, 2, 1, true]] });
  const result = await run([...responses.slice(0, 4), draft, { ...responses[3], answer: 1 }], {
    limit: 9,
    audience: borderline,
  });
  assert.equal(result.pack.length, 0);
  assert.match(result.rejected[0].reason, /disagrees/);
  const tight = await run([...responses.slice(0, 4)], { limit: 8, audience: borderline });
  assert.equal(tight.calls, 5);
  assert.equal(tight.pack.length, 0);
});

test('a corroboration failure is not a writing retry', async () => {
  const result = await run([...responses.slice(0, 4)], {
    limit: 20,
    audience: () => ({ scores: [[0, 4, 4, 2, false]] }),
  });
  assert.equal(result.calls, 5);
  assert.equal(result.pack.length, 0);
});

test('equivalent wording requires two real supporting excerpts and audience confirmation', async () => {
  const paraphrase = { ...draft, options: ['Train station', ...draft.options.slice(1)] };
  const { pack } = await run([...responses.slice(0, 2), paraphrase, ...responses.slice(3)]);
  assert.equal((await buildPack(pack, articles, now)).length, 1);
  const edited = articles.map((a, i) => (i === 0 ? { ...a, summary: 'Correction published.' } : a));
  assert.deepEqual(await buildPack(pack, edited, now), []);
});

test('desk researches a near miss, corroborates, writes, blind checks and assembles only a preview', async () => {
  const result = await run([...responses]);
  assert.equal(result.calls, 6);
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
test('rolling candidates retain blind citations and fail if one source edits its evidence', async () => {
  const { pack } = await run([...responses]);
  const prior = previewSchema.parse(JSON.parse(JSON.stringify(pack)));
  assert.deepEqual(prior[0].reviewEvidence, responses[3].detail);
  const changed = articles.map((a, i) => (i === 1 ? { ...a, summary: 'Correction issued.' } : a));
  const result = await run([], { prior, articles: changed, clusters: [] });
  assert.equal(result.calls, 0);
  assert.deepEqual(result.pack, []);
});

test('agents cannot manufacture coverage or force a vetoed story through', async () => {
  const weak = await run([responses[0], { sources: [0, 1, 1], development: 'Opened' }]);
  assert.equal(weak.pack.length, 0);
  assert.equal(weak.calls, 2);
  assert.equal((await run([...responses.slice(0, 4), { keep: [] }])).pack.length, 0);
});
test('editorial vetoes are recorded and never produce a publishable batch', async () => {
  const veto = { reject: 'insufficient evidence' };
  for (const replies of [[veto], [...responses.slice(0, 4), veto]]) {
    const { pack, rejected } = await run(replies);
    assert.deepEqual(pack, []);
    assert.equal(rejected[0].reason, veto.reject);
  }
});

test('one malformed assignment can retry inside the budget, never an editorial veto', async () => {
  const replies = [...responses];
  let attempts = 0;
  const ask = async () => {
    if (++attempts === 1) throw new Error('Malformed model response');
    return replies.shift();
  };
  const result = await run([], { limit: 7, ask });
  assert.equal(result.calls, 7);
  assert.equal(result.pack.length, 1);
  attempts = 0;
  await assert.rejects(run([], { limit: 6, ask }), /Malformed model/);
  assert.equal(attempts, 1);
});

test('one targeted rewrite is blind checked, budgeted and logged before chief selection', async () => {
  const flawed = { ...draft, question: 'Where did the new rail station open yesterday?' };
  const replies = [...responses.slice(0, 2), flawed, ...responses.slice(2)];
  const result = await run(replies, { limit: 7 });
  assert.equal(result.calls, 7);
  assert.match(result.trace.find((t) => t.role === 'revise').reason, /contains the correct answer/);
  assert.equal(result.pack[0].draft.question, draft.question);
  const tight = await run([...responses.slice(0, 2), flawed]);
  assert.equal(tight.calls, 3);
  assert.match(tight.rejected[0].reason, /contains the correct answer/);
});

test('a rolling edition can reach the production floor across runs', async () => {
  const {
    pack: [item],
  } = await run([...responses]);
  const prior = Array.from({ length: 20 }, (_, i) => ({
    ...item,
    draft: { ...draft, story: `Event ${i}`, question: `Which facility opened in district ${i}?` },
    coverage: item.coverage.map((a) => ({ ...a, url: `${a.url}/${i}` })),
  }));
  const reports = prior.flatMap((i) => i.coverage.map((a, j) => ({ ...articles[j], url: a.url })));
  const result = await run([{ keep: prior.map((_, i) => i) }], {
    clusters: [],
    prior: previewSchema.parse(prior),
    articles: reports,
  });
  assert.equal(result.pack.length, 20);
});

test('a scheduled date and mixed person/object options are sent back to the writer', async () => {
  for (const flawed of [
    { ...draft, question: 'On what date is the central opening scheduled?' },
    { ...draft, options: ['rail station', 'James Morgan', 'Sarah Jones', 'bus terminal'] },
  ]) {
    const result = await run([...responses.slice(0, 2), flawed]);
    assert.equal(result.calls, 3);
    assert.match(result.rejected[0].reason, /date|parallel/);
  }
});

test('ongoing emergency evacuations cannot become a game even if an editor suggests them', async () => {
  const unsafe = { ...draft, question: 'What opened during mandatory evacuations in the city?' };
  const result = await run([...responses.slice(0, 2), unsafe]);
  assert.equal(result.calls, 3);
  assert.match(result.rejected[0].reason, /too grim/);
});

test('desk skips known stories and reserves the final editorial call', async () => {
  const { pack } = await run([...responses]);
  const next = await run([{ keep: [0] }], { prior: pack });
  assert.equal(next.calls, 2);
  assert.equal(next.pack.length, 1);
  await assert.rejects(run([], { limit: 4 }), /budget/);
});
