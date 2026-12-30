import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkDeployment, summarize } from './monitor.mjs';

const now = Date.parse('2026-01-15T00:00Z');
const bank = [{ generatedAt: new Date(now).toISOString() }];
const health = {
  packVersion: createHash('sha256').update(JSON.stringify(bank)).digest('hex'),
  playable: 20,
  expiringWithinThreeDays: 2,
};

test('monitor detects wrong deployments, dwindling stocks and stale content independently', () => {
  assert.deepEqual(checkDeployment(bank, health, now), []);
  assert.match(checkDeployment(bank, { ...health, packVersion: 'old' }, now).join(), /mismatch/);
  assert.match(checkDeployment(bank, { ...health, expiringWithinThreeDays: 19 }, now).join(), /remaining/);
  assert.match(checkDeployment(bank, health, now + 4 * 86400000).join(), /72 hours/);
  assert.throws(() => checkDeployment(bank, {}, now), /Invalid/);
});

test('worker records no-change, failed and busy attempts without inventing publication', () => {
  const one = summarize({}, 'published', { calls: 8, rejected: [], selected: ['story'] }, now);
  const two = summarize(
    one,
    'unchanged',
    { calls: 1, rejected: [{ reason: 'veto' }], selected: [] },
    now + 1,
  );
  const three = summarize(two, 'busy', null, now + 2);
  const four = summarize(three, 'failed', null, now + 3);
  assert.equal(four.lastPublication, one.lastRun);
  assert.equal(four.lastInference, two.lastRun);
  assert.equal(four.consecutiveFailures, 2);
  assert.equal(four.busyRuns, 1);
  assert.equal(two.rejected, 1);
  assert.equal(summarize(four, 'tested', null, now + 4).consecutiveFailures, 0);
});
