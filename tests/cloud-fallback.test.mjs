import test from 'node:test';
import assert from 'node:assert/strict';
import { Backend } from '../src/service.js';

test('authenticated offline cloud route, local precedence, quota response, account isolation', async () => {
  const saved = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  const ctx = { owner: 'user1', epoch: 1 };
  let requests = [], status = 200;
  globalThis.window = { addEventListener() {} };
  globalThis.document = { addEventListener() {} };
  globalThis.fetch = async (url, opts) => {
    requests.push({ url, opts });
    return new Response(JSON.stringify(status === 200 ? { available: true } : { error: 'quota' }), { status });
  };
  try {
    const db = { auth: { getSession: async () => ({ data: { session: { user: { id: ctx.owner }, access_token: 'test-token' } } }) } };
    const b = new Backend(db, { supabaseUrl: 'https://test.supabase.co', publishableKey: 'public-test',
      allowedTunnelHosts: ['local.example'], allowedTunnelSuffixes: [] }, () => ({ ...ctx }), () => {});
    b.state = 'offline';
    await b.refreshCloud();
    const target = b.chatTarget();
    assert.equal(target.provider, 'gemini');
    await b.api('/api/chat', { method: 'POST', body: '{}' }, target);
    assert.equal(requests[1].opts.headers.Authorization, 'Bearer test-token');
    assert.equal(requests[1].url, 'https://test.supabase.co/functions/v1/smart-worker');
    status = 429;
    await assert.rejects(b.api('/api/chat', { method: 'POST', body: '{}' }, target), /Лимит/);
    b.target = { instance: 'local', endpoint: 'https://local.example', heartbeat: new Date().toISOString() };
    b.state = 'online';
    assert.equal(b.chatTarget().instance, 'local');
    b.target = null; b.state = 'offline';
    ctx.owner = 'user2'; ctx.epoch++;
    assert.equal(b.chatTarget(), null);
  } finally { Object.assign(globalThis, saved); }
});
