import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function checkDeployment(bank, health, now = Date.now()) {
  const { playable, expiringWithinThreeDays: expiring, packVersion } = health;
  if (
    !Number.isInteger(playable) ||
    !Number.isInteger(expiring) ||
    expiring < 0 ||
    expiring > playable ||
    typeof packVersion !== 'string'
  )
    throw new Error('Invalid current-events health response');
  const expected = createHash('sha256').update(JSON.stringify(bank)).digest('hex');
  const latest = Math.max(...bank.map((q) => Date.parse(q.generatedAt) || 0));
  const alerts = [];
  if (packVersion !== expected)
    alerts.push('Deployed pack mismatch: server is not serving the checked-out bank');
  if (playable - expiring < 3)
    alerts.push(`Only ${playable - expiring} questions remaining after three days`);
  if (!(latest > now - 72 * 3600000 && latest <= now)) alerts.push('No fresh generation within 72 hours');
  return alerts;
}

export function summarize(previous, outcome, desk, now = Date.now()) {
  const lastRun = new Date(now).toISOString();
  return {
    ...previous,
    outcome,
    lastRun,
    lastInference: desk?.calls ? lastRun : previous.lastInference,
    lastPublication: outcome === 'published' ? lastRun : previous.lastPublication,
    consecutiveFailures: ['busy', 'failed'].includes(outcome) ? (previous.consecutiveFailures ?? 0) + 1 : 0,
    busyRuns: (previous.busyRuns ?? 0) + Number(outcome === 'busy'),
    calls: desk?.calls ?? 0,
    rejected: (desk?.rejected.length ?? 0) + (desk?.excludedByPackChecks?.length ?? 0),
    selected: desk?.selected.length ?? 0,
  };
}

function load(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [command, state, outcome] = process.argv.slice(2);
  if (command === 'record') {
    const path = `${state}/status.json`;
    const status = summarize(load(path) ?? {}, outcome, load('.newsroom/editorial-log.json'));
    if (load('.newsroom/report.json')) status.lastDiscovery = status.lastRun;
    writeFileSync(`${path}.tmp`, JSON.stringify(status, null, 2) + '\n');
    renameSync(`${path}.tmp`, path);
    console.log(status);
  } else if (command === 'verify') {
    const response = await fetch(new URL('/health/current-events', process.env.NEWS_SERVER_URL), {
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
    });
    if (!response.ok) throw new Error(`Current Events health HTTP ${response.status}`);
    const health = await response.json();
    const alerts = checkDeployment(load('packages/shared/src/questions/current-events.json'), health);
    console.log({ playable: health.playable, expiringWithinThreeDays: health.expiringWithinThreeDays });
    if (alerts.length) throw new Error(alerts.join('; '));
  } else throw new Error('Use record or verify');
}
