import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePack } from './publish.mjs';

const now = new Date('2026-01-04T12:00:00Z');
const make = (id, question) => ({
  id: `current-events-dynamic-${id}`,
  question,
  category: 'current-events',
  difficulty: 'medium',
  options: ['Rail station', 'Airport terminal', 'Ferry terminal', 'Bus depot'],
  correctIndex: 0,
  publishedAt: '2026-01-03T08:00:00Z',
  expiresAt: '2026-01-24T08:00:00Z',
  sourceUrl: `https://example.org/${id}`,
});
const a = make('a', 'What opened in the central district of the city?');
const b = make('b', 'Which facility was renovated in the capital?');
const c = make('c', 'What did the mayor inaugurate on Tuesday?');
const old = { ...a, id: 'expired', expiresAt: '2026-01-02T08:00:00Z' };

test('no candidates, duplicates and a thin first pack never erase the last bank', () => {
  assert.equal(mergePack([old], [], now), null);
  assert.equal(mergePack([old], [a, b], now), null);
  assert.equal(mergePack([a, b, c], [{ ...a, id: 'new' }], now), null);
  assert.equal(
    mergePack([a, b, c], [{ ...a, id: 'new', question: 'Which public facility opened in London?' }], now),
    null,
  );
});
test('merge preserves active entries and drops expired and blocked items only on successful replacement', () => {
  const blocked = { ...a, id: 'blocked' };
  const retained = Array.from({ length: 17 }, (_, i) =>
    make(`live-${i}`, `Which event was held in district ${i}?`),
  );
  const live = [old, a, blocked, b, ...retained];
  assert.equal(mergePack(live.slice(0, -1), [c], now, new Set(['blocked'])), null);
  const update = mergePack(live, [c], now, new Set(['blocked']));
  assert.deepEqual(update, { questions: [a, b, ...retained, c], added: 1, removed: 2 });
  assert.equal(live.length, 21);
  assert.equal(mergePack([a, b], [c], now, new Set([c.id])), null);
  assert.throws(() => mergePack([a, b], [{ ...c, correctIndex: 7 }], now), /Invalid new/);
});
