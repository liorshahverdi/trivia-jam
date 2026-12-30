import { z } from 'zod';

const task = `You edit a weekly news quiz for casual US headline readers. Score every candidate independently using the SAME anchors, not a quota. Return only {"scores":[[0,3,4,2,true]]}. Exactly one row per candidate: [id, recognizable, central, fairOptions, corroborated]. Use integers and JSON booleans.
Recognizable (0-4) rates the STORY, not the answer. 0 obscure; 1 specialist; 2 a recognizable news story given the setup; 3 widely reported; 4 dominant headline. Consider the supplied independent reach, not personal memory.
Central (0-4) rates the ANSWER: 0 unrelated; 1 obscure detail like a password type or committee; 2 secondary fact; 3 concrete headline fact; 4 the defining development. A component being replaced can be the headline itself; a technical detail about how an unrelated event happened is not. Ask whether a headline reader would recall the answer.
FairOptions (0-2): 0 ambiguous or giveaway, 1 weak distractors, 2 four plausible parallel choices with one clear answer.
Corroborated: true only if two independent quoted passages each establish the keyed answer, including exact equivalents but not extra specificity. Reject partisan framing, exploitative or graphic content by scoring central zero. No prose.`;
const rating = (max) => z.number().int().min(0).max(max);
const response = z.object({
  scores: z.array(z.tuple([z.number().int().nonnegative(), rating(4), rating(4), rating(2), z.boolean()])),
});

function assess([id, recognizable, central, fairOptions, corroborated]) {
  const total = recognizable + central + fairOptions;
  const issues = [];
  if (!corroborated) issues.push('corroborated');
  if (recognizable < 2) issues.push('recognizable');
  if (central < 3) issues.push('central');
  if (fairOptions < 2) issues.push('fairOptions');
  if (total < 8) issues.push('score below 8');
  return {
    id,
    recognizable,
    central,
    fairOptions,
    corroborated,
    total,
    issues,
    revisable: issues.length > 0 && corroborated && recognizable >= 2 && central > 0 && total >= 5,
  };
}

export async function rateAudience(items, call, today, trace) {
  const audience = items.map(({ draft, coverage, reviewEvidence }, id) => ({
    id,
    draft,
    outlets: coverage.length,
    origins: new Set(coverage.map((a) => a.origin)).size,
    citations: reviewEvidence.map(({ index, evidence }) => ({ outlet: coverage[index].outlet, evidence })),
  }));
  const { scores } = response.parse(await call('audience', task, { today, audience }));
  const ratings = new Map();
  for (const row of scores) {
    const score = assess(row);
    if (!items[score.id] || ratings.has(score.id)) throw new Error('Invalid audience candidate index');
    ratings.set(score.id, score);
    trace.push({ role: 'rating', story: items[score.id].draft.story, ...score });
  }
  return items.map((_, id) => ratings.get(id) ?? { id, issues: ['missing score'], revisable: false });
}

export function revisionPrompt({ central, fairOptions }) {
  const guidance = [];
  if (central < 3)
    guidance.push(
      'Change the angle. Ask for the main action, decision, named subject or result, not a side detail.',
    );
  if (fairOptions < 2)
    guidance.push('Replace weak distractors with believable alternatives of the same type and specificity.');
  return `Rewrite the previous draft about the same event. ${guidance.join(' ')} Use only the original reports. Return a complete new draft.`;
}
