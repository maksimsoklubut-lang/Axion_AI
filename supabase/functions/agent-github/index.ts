import { artifacts, publish } from './publish.ts';
const env = (k: string) => Deno.env.get(k) || '';
const encoder = new TextEncoder();
const b64 = (b: Uint8Array) =>
  btoa(Array.from(b, (c) => String.fromCharCode(c)).join(''))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
async function installation(repo: string) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    b64(encoder.encode('{"alg":"RS256","typ":"JWT"}')) +
    '.' +
    b64(
      encoder.encode(
        JSON.stringify({ iat: now - 30, exp: now + 450, iss: env('AXION_GITHUB_APP_ID') }),
      ),
    );
  const pem = env('AXION_GITHUB_PKCS8').replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey(
    'pkcs8',
    Uint8Array.from(atob(pem), (s) => s.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const token =
    unsigned +
    '.' +
    b64(
      new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned))),
    );
  const result = await github(
    token,
    'POST',
    '/app/installations/' + encodeURIComponent(env('AXION_GITHUB_INSTALLATION')) + '/access_tokens',
    {
      repositories: [repo.split('/')[1]],
      permissions: { contents: 'write', pull_requests: 'write' },
    },
  );
  return result.token;
}
async function github(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  optional = false,
) {
  const r = await fetch('https://api.github.com' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': 'Axion-Agent',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (optional && r.status === 404) return null;
  if (!r.ok) throw Error('github_' + r.status);
  return r.json();
}
Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (!origin || origin !== env('AXION_GITHUB_ORIGIN')) return new Response(null, { status: 403 });
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
  };
  const send = (status: number, obj: unknown) =>
    new Response(JSON.stringify(obj), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return send(405, { error: 'method' });
  const auth = req.headers.get('Authorization') || '',
    repo = env('AXION_GITHUB_REPO');
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    !env('AXION_GITHUB_PKCS8') ||
    !env('AXION_GITHUB_USER_ID')
  )
    return send(503, { error: 'disabled' });
  if (!/^Bearer [^\s]+$/.test(auth)) return send(401, { error: 'auth' });
  try {
    const supabase = env('SUPABASE_URL'),
      h = { Authorization: auth, apikey: env('SUPABASE_ANON_KEY') };
    const get = (path: string) =>
      fetch(supabase + path, { headers: h, redirect: 'error', signal: AbortSignal.timeout(7000) });
    const user = await get('/auth/v1/user');
    if (!user.ok || (await user.json()).id !== env('AXION_GITHUB_USER_ID'))
      return send(403, { error: 'denied' });
    const reader = req.body?.getReader();
    if (!reader) return send(400, { error: 'input' });
    let raw = '',
      size = 0;
    const dec = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2048) return send(413, { error: 'size' });
        raw += dec.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const body = JSON.parse(raw + dec.decode());
    if (
      !/^[a-f0-9-]{36}$/i.test(body.task) ||
      !Number.isSafeInteger(body.rev) ||
      !['prepare', 'publish'].includes(body.action)
    )
      return send(400, { error: 'input' });
    const result = await get(
      '/rest/v1/axion_agent_tasks?select=id,rev,state&id=eq.' +
        body.task +
        '&owner=eq.' +
        env('AXION_GITHUB_USER_ID'),
    );
    if (!result.ok) return send(403, { error: 'task' });
    const [task] = await result.json();
    if (!task || task.rev !== body.rev) return send(409, { error: 'stale' });
    const files = await artifacts(task, repo),
      paths = files.map(({ path, sha, size }) => ({ path, sha, size }));
    const marker =
      'Axion task ' +
      task.id +
      ' · ' +
      b64(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(paths))),
        ),
      );
    const slot = Math.floor(Date.now() / 300000);
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(env('AXION_GITHUB_PKCS8')),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const challenge = async (n: number) =>
      b64(
        new Uint8Array(
          await crypto.subtle.sign(
            'HMAC',
            key,
            encoder.encode([repo, task.id, task.rev, marker, n].join('|')),
          ),
        ),
      );
    if (body.action === 'prepare')
      return send(200, { repo, paths, challenge: await challenge(slot) });
    if (
      body.confirm !== true ||
      ![await challenge(slot), await challenge(slot - 1)].includes(body.challenge)
    )
      return send(403, { error: 'approval' });
    const token = await installation(repo);
    const number = await publish(
      (m: string, p: string, b?: unknown, o?: boolean) => github(token, m, p, b, o),
      repo,
      task.id,
      files,
      marker,
    );
    return send(200, { number });
  } catch {
    return send(409, { error: 'publish_unavailable' });
  }
});
