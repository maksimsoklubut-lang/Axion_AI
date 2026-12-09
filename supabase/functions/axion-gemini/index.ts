// Axion cloud fallback. No keys or user messages are logged.
const origin = 'https://maksimsoklubut-lang.github.io';
const models = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
  'gemma-4-26b-a4b-it': 'Gemma 4 26B-A4B',
  'gemma-4-31b-it': 'Gemma 4 31B',
  'glm-4.7-flash': 'GLM-4.7-Flash Instant',
  'glm-4.7-flash-thinking': 'GLM-4.7-Flash Thinking',
} as const;
type Model = keyof typeof models;
function chooseModel(requested: unknown, estimate: number): Model | null {
  if (requested === undefined) return 'gemini-3.5-flash-lite'; // old frontend
  if (requested === 'auto') {
    // Context-length heuristic, not a quality classifier or quota bypass.
    return estimate <= 3000 ? 'gemma-4-26b-a4b-it' :
      estimate <= 10000 ? 'gemma-4-31b-it' : 'gemini-3.5-flash-lite';
  }
  return typeof requested === 'string' && Object.hasOwn(models, requested) ? requested as Model : null;
}
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
function env(name: string) { return Deno.env.get(name) || ''; }
async function boundedBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw Error('body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 256000) throw Error('size');
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally { await reader.cancel().catch(() => {}); }
}
Deno.serve(async (req) => {
  if (req.headers.get('Origin') !== origin) return json({ error: 'origin' }, 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'method' }, 405);
  const base = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const admin = env('SUPABASE_SERVICE_ROLE_KEY');
  const key = env('GEMINI_API_KEY');
  const zaiKey = env('ZAI_API_KEY');
  const zaiEnabled = !!zaiKey && env('AXION_ZAI_ENABLED') === 'true';
  // Closed by default. Explicit authenticated mode is for controlled testing or eligible deployments.
  const accessMode = env('AXION_GEMINI_ACCESS_MODE') || 'allowlist';
  const allowed = env('AXION_GEMINI_ALLOWED_EMAILS').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const allConfirmed = accessMode === 'authenticated';
  if (!base || !anon || !admin || !key ||
      (!allConfirmed && (accessMode !== 'allowlist' || !allowed.length)) ||
      env('AXION_GEMINI_ENABLED') !== 'true')
    return json({ error: 'cloud_disabled' }, 503);
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer [^\s]+$/.test(auth)) return json({ error: 'auth' }, 401);
  try {
    const who = await fetch(base + '/auth/v1/user', {
      headers: { apikey: anon, Authorization: auth },
      signal: AbortSignal.timeout(8000),
    });
    if (!who.ok) return json({ error: 'auth' }, 401);
    const user = await who.json();
    if (!user.id || !user.email_confirmed_at || !user.email ||
        (!allConfirmed && !allowed.includes(String(user.email).toLowerCase())))
      return json({ error: 'not_allowed' }, 403);
    if (req.method === 'GET') return json({ available: true, model: 'gemini-3.5-flash-lite', models: Object.keys(models).filter(m => !m.startsWith('glm-') || zaiEnabled), router_version: 5 });
    let payload;
    try { payload = await boundedBody(req); } catch { return json({ error: 'invalid_body' }, 400); }
    const input = payload?.messages;
    if (!Array.isArray(input) || !input.length || input.length > 79)
      return json({ error: 'messages' }, 400);
    let chars = 0;
    for (const m of input) {
      if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' ||
          !m.content.trim() || (m.attachment_ids && (!Array.isArray(m.attachment_ids) || m.attachment_ids.length)))
        return json({ error: 'text_only' }, 400);
      chars += m.content.length;
    }
    if (chars > 80000 || input[0].role !== 'user' || input.at(-1).role !== 'user' ||
        input.some((m, i) => i > 0 && m.role === input[i - 1].role))
      return json({ error: 'context_limit' }, 400);
    // Conservative UTF-8 byte budget plus per-turn/system overhead. Not an exact tokenizer.
    const estimate = input.reduce((n, m) => n + new TextEncoder().encode(m.content).length + 64, 512);
    const model = chooseModel(payload.cloud_model, estimate);
    if (!model) return json({ error: 'invalid_model' }, 400);
    const isZai = model.startsWith('glm-');
    if (isZai && !zaiEnabled) return json({ error: 'invalid_model' }, 400);
    if (model.startsWith('gemma-') && estimate > 14400)
      return json({ error: 'model_context_limit' }, 400);
    const requestId = crypto.randomUUID();
    const rpcHeaders = { apikey: admin, Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' };
    const release = async () => {
      if (!isZai) return;
      try {
        await fetch(base + '/rest/v1/rpc/axion_zai_release', {
          method: 'POST', headers: rpcHeaders, body: JSON.stringify({ p_request: requestId }),
          signal: AbortSignal.timeout(5000),
        });
      } catch { /* lease expires automatically */ }
    };
    const reserve = await fetch(base + '/rest/v1/rpc/' + (isZai ? 'axion_zai_reserve' : 'axion_cloud_reserve'), {
      method: 'POST',
      headers: { apikey: admin, Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
      body: JSON.stringify(isZai ? { p_user: user.id, p_request: requestId, p_input: estimate } : { p_user: user.id, p_model: model, p_input: estimate }),
      signal: AbortSignal.timeout(8000),
    });
    if (!reserve.ok) return json({ error: 'quota_unavailable' }, 503);
    const decision = await reserve.json();
    if (decision !== 'ok') {
      if (decision === 'context_limit') return json({ error: 'model_context_limit' }, 400);
      if (['user_quota', 'global_quota', 'model_quota', 'concurrency_limit'].includes(decision)) return json({ error: decision }, 429);
      return json({ error: 'quota_unavailable' }, 503);
    }
    const max = Math.min(4096, Math.max(64, Number(payload.max_new_tokens) || 4096));
    const contents = input.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const start = Date.now();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 95000);
    req.signal.addEventListener('abort', () => abort.abort(), { once: true });
    let upstream: Response;
    try {
      if (isZai) {
        upstream = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
          method: 'POST', headers: { Authorization: 'Bearer ' + zaiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'glm-4.7-flash', stream: true, max_tokens: Math.floor(max),
            thinking: { type: model === 'glm-4.7-flash-thinking' ? 'enabled' : 'disabled' },
            messages: [{ role: 'system', content: 'You are GLM-4.7-Flash in Axion. Answer in the user language. Do not claim access to local files, tools or live web search.' }, ...input.map(m => ({ role: m.role, content: m.content }))],
          }), signal: abort.signal, redirect: 'error',
        });
      } else upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse', {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are ' + models[model] + ', a cloud model in Axion. Answer in the user language. Be clear about limitations; do not claim access to local files, tools or live web search.' }] },
          contents, generationConfig: { maxOutputTokens: Math.floor(max), candidateCount: 1 }
        }),
        signal: abort.signal,
      });
    } catch { clearTimeout(timer); await release(); return json({ error: 'upstream_unavailable' }, 502); }
    if (!upstream.ok || !upstream.body) {
      clearTimeout(timer); await upstream.body?.cancel().catch(() => {});
      await release();
      return json({ error: isZai ? 'zai_error' : 'gemini_error' }, upstream.status === 429 ? 429 : 502);
    }
    const reader = upstream.body.getReader(), enc = new TextEncoder(), dec = new TextDecoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let content = '', reason = '', remainder = '', finish = '', tokens = 0;
        const emit = (event: unknown) => controller.enqueue(enc.encode(JSON.stringify(event) + '\n'));
        function parse(block: string) {
          const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
          if (!data || data === '[DONE]') return;
          const e = JSON.parse(data);
          if (e.error) throw Error('upstream');
          if (isZai) {
            const c = e.choices?.[0], d = c?.delta;
            if (typeof d?.reasoning_content === 'string' && d.reasoning_content) {
              reason += d.reasoning_content;
              if (reason.length > 1000000) throw Error('size');
              emit({ type: 'delta', reason: d.reasoning_content });
            }
            if (typeof d?.content === 'string' && d.content) {
              content += d.content;
              if (content.length > 1000000) throw Error('size');
              emit({ type: 'delta', content: d.content });
            }
            if (c?.finish_reason) finish = c.finish_reason;
            if (Number.isFinite(e.usage?.completion_tokens)) tokens = e.usage.completion_tokens;
            return;
          }
          const c = e.candidates?.[0];
          for (const part of c?.content?.parts || []) {
            if (part.thought || typeof part.text !== 'string') continue;
            content += part.text;
            if (content.length > 1000000) throw Error('size');
            emit({ type: 'delta', content: part.text });
          }
          if (c?.finishReason) finish = c.finishReason;
          if (Number.isFinite(e.usageMetadata?.candidatesTokenCount)) tokens = e.usageMetadata.candidatesTokenCount;
        }
        try {
          emit({ type: 'start', model });
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            remainder += dec.decode(value, { stream: true });
            const blocks = remainder.split(/\r?\n\r?\n/);
            remainder = blocks.pop() || '';
            for (const block of blocks) parse(block);
            if (remainder.length > 2000000) throw Error('event_size');
          }
          parse(remainder + dec.decode());
          if (!content || !finish) throw Error('empty_or_interrupted');
          emit({ type: 'done', content, reason, tokens, total_s: (Date.now() - start) / 1000, hit_limit: finish !== (isZai ? 'stop' : 'STOP'), artifacts: [], model });
          controller.close();
        } catch { try { emit({ type: 'error' }); controller.close(); } catch { /* disconnected */ } }
        finally { clearTimeout(timer); await reader.cancel().catch(() => {}); await release(); }
      },
      async cancel() { clearTimeout(timer); abort.abort(); await reader.cancel().catch(() => {}); await release(); }
    });
    return new Response(stream, { headers: { ...cors, 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  } catch { return json({ error: 'cloud_unavailable' }, 503); }
});
