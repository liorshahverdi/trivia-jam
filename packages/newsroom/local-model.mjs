import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';

// The command is an operator-selected executable, never a shell string from a feed.
function invoke(command, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, [], { timeout: 300000, maxBuffer: 256 * 1024 }, (error, stdout) => {
      if (error?.code === 75) reject(Object.assign(new Error('Local model is busy'), { code: 'MODEL_BUSY' }));
      else if (error) reject(new Error(`Local model command failed (${error.code ?? error.signal})`));
      else resolve(stdout);
    });
    child.stdin.on('error', () => reject(new Error('Local model command closed stdin')));
    child.stdin.end(JSON.stringify(input));
  });
}

function endpoint(base) {
  const url = new URL(base.replace(/\/$/, '') + '/chat/completions');
  if (
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Use a loopback HTTP endpoint or a local executable');
  }
  return url;
}

export function modelClient(env, request = fetch, execute = invoke) {
  const limit = Number(env.NEWS_MAX_CALLS ?? 17);
  const command = env.NEWS_MODEL_COMMAND;
  const model = env.NEWS_MODEL;
  if (!Number.isInteger(limit) || limit < 2 || limit > 60 || !model || (!command && !env.NEWS_BASE_URL))
    throw new Error('Configure NEWS_MODEL and either NEWS_BASE_URL or NEWS_MODEL_COMMAND');
  if (command && (!isAbsolute(command) || env.NEWS_BASE_URL))
    throw new Error('Use one absolute local command path only');
  const url = command ? null : endpoint(env.NEWS_BASE_URL);
  let calls = 0;
  return async (task, data) => {
    if (++calls > limit) throw new Error('Call budget exhausted');
    const input = {
      model,
      messages: [
        { role: 'system', content: task },
        { role: 'user', content: JSON.stringify(data) },
      ],
    };
    let raw;
    if (command) raw = await execute(command, input);
    else {
      const response = await request(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(300000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...input, max_tokens: 1600, response_format: { type: 'json_object' } }),
      });
      if (!response.ok) throw new Error(`Model HTTP ${response.status}`);
      raw = (await response.json()).choices?.[0]?.message?.content;
    }
    let result;
    try {
      result = JSON.parse(raw);
    } catch {
      throw new Error('Malformed model response');
    }
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw new Error('Malformed model response');
    return result;
  };
}
