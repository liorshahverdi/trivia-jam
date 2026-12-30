import { MIN_QUESTIONS_PER_CATEGORY } from '@trivia-jam/shared';
import { deduplicate } from '../tools/src/deduplicator.ts';
import { validateStaticCurrentEventQuestion } from '../tools/src/current-events-static.ts';
import { readBlocklist } from '../tools/src/writer.ts';

// Only called with this run's in-memory buildPack output, never an edited artifact.
export function mergePack(existing, incoming, now = new Date(), blocked = readBlocklist()) {
  if (!incoming.length) return null;
  const keep = existing.filter((q) => {
    if (blocked.has(q.id)) return false;
    if (!q.expiresAt) return true;
    const expiry = Date.parse(q.expiresAt);
    if (!Number.isFinite(expiry)) throw new Error('Invalid existing expiry; refusing to rewrite pack');
    return expiry > now.getTime();
  });
  const ids = new Set(keep.map((q) => q.id));
  const sources = new Set(keep.map((q) => q.sourceUrl));
  const { unique } = deduplicate(incoming, keep);
  const additions = [];
  for (const q of unique) {
    if (blocked.has(q.id) || ids.has(q.id) || sources.has(q.sourceUrl)) continue;
    if (!validateStaticCurrentEventQuestion(q, now, 7).valid || !(Date.parse(q.expiresAt) > now.getTime()))
      throw new Error('Invalid new question; refusing to rewrite pack');
    ids.add(q.id);
    sources.add(q.sourceUrl);
    additions.push(q);
  }
  // Accumulate the first edition in the private rolling cache, not in production.
  if (!additions.length || keep.length + additions.length < MIN_QUESTIONS_PER_CATEGORY) return null;
  return {
    questions: [...keep, ...additions],
    added: additions.length,
    removed: existing.length - keep.length,
  };
}
