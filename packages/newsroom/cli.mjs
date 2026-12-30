import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isSafeArticleForTrivia } from '../tools/src/current-events-static.ts';
import { discover, rank } from './scout.mjs';
import { modelClient } from './local-model.mjs';
import { runDesk } from './desk.mjs';
import { previewSchema } from './schema.mjs';
import { buildPack } from './pack.mjs';
import { mergePack } from './publish.mjs';

const bank = 'packages/shared/src/questions/current-events.json';

const dir = '.newsroom';
async function cached(name) {
  try {
    return JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}
async function save(name, content) {
  const path = `${dir}/${name}.json`;
  await writeFile(`${path}.tmp`, JSON.stringify(content, null, 2) + '\n');
  await rename(`${path}.tmp`, path);
}
async function run(command) {
  if (!['scan', 'draft', 'stage'].includes(command))
    throw new Error('Use npm run newsroom -- scan, draft or stage');
  await mkdir(dir, { recursive: true });
  if (command !== 'scan') {
    for (const name of ['current-events', 'editorial-log', 'evidence'])
      await rm(`${dir}/${name}.json`, { force: true });
  }
  const { articles, errors } = await discover();
  const now = new Date();
  const previous = await cached('history');
  const retained = [...new Map([...previous, ...articles].map((a) => [a.url, a])).values()].filter((a) => {
    const age = now - Date.parse(a.publishedAt);
    return age >= 0 && age < 7 * 86400000;
  });
  const suitable = retained.filter((article) =>
    isSafeArticleForTrivia({ ...article, description: article.summary }),
  );
  const clusters = rank(suitable, now);
  const qualified = clusters.filter((c) => c.eligible);
  await save('history', retained);
  await save('report', { errors, qualified, nearMisses: clusters.filter((c) => !c.eligible).slice(0, 10) });
  console.log({ articles: articles.length, retained: retained.length, eligible: qualified.length, errors });
  if (!articles.length) throw new Error('No feed articles returned');
  if (command === 'scan') return;
  const ask = modelClient(process.env);
  const prior = previewSchema.parse(await cached('rolling'));
  const live = JSON.parse(await readFile(bank, 'utf8'));
  const { pack, trace, rejected, calls } = await runDesk({
    clusters,
    articles: suitable,
    prior,
    live,
    ask,
    now,
    limit: Number(process.env.NEWS_MAX_CALLS ?? 17),
  });
  const questions = await buildPack(pack, retained, now);
  const accepted = pack.filter((item) => questions.some((q) => q.question === item.draft.question));
  const excluded = pack.filter((item) => !accepted.includes(item)).map((item) => item.draft.story);
  await save('editorial-log', {
    calls,
    trace,
    rejected,
    excludedByPackChecks: excluded,
    selected: accepted.map((i) => i.draft.story),
  });
  await save('rolling', accepted);
  if (!questions.length) {
    console.log('No questions passed review. No pack written.');
    return;
  }
  await save('evidence', accepted);
  await save('current-events', questions);
  console.log({ preview: questions.length, rejected: rejected.length, calls });
  if (command === 'stage') {
    const result = mergePack(live, questions, now);
    if (!result) return console.log('No safe update yet. Keeping the current bank.');
    await writeFile(`${bank}.tmp`, JSON.stringify(result.questions, null, 2) + '\n');
    await rename(`${bank}.tmp`, bank);
    console.log({ added: result.added, removed: result.removed, total: result.questions.length });
  }
}
try {
  await run(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
