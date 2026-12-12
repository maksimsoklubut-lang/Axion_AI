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

test('task handoff pins a confirmed model, owner and key source while Kaggle stays online', async (t) => {
  const account = { owner: 'first', epoch: 1 };
  const id = 'gemini-3.1-flash-lite';
  const posts = [];
  let source = 'personal';
  let probes = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://test.supabase.co/functions/v1/smart-worker');
    if (opts.method === 'POST') {
      posts.push(JSON.parse(opts.body).cloud_model);
      return new Response('ok');
    }
    probes++;
    return Response.json({available: true, models: [id], google_source: source});
  });
  const backend = Object.assign(Object.create(Backend.prototype), {
    state: 'online',
    account: () => ({ ...account }),
    changed() {},
    target: { instance: 'local', endpoint: 'https://local.example', heartbeat: new Date().toISOString() },
    config: {
      supabaseUrl: 'https://test.supabase.co', allowedTunnelHosts: ['local.example'],
      allowedTunnelSuffixes: [], publishableKey: 'fixture'
    },
    db: { auth: { getSession: async () => ({data: {session: {
      user: {id: account.owner}, access_token: 'fixture'
    }}}) } },
  });
  await backend.refreshCloud();
  assert.equal(probes, 0);
  assert.equal(backend.agentTarget(id), null);
  await backend.refreshCloud(false, true);
  const target = backend.agentTarget(id);
  assert.equal(backend.agentTarget('auto').instance, 'local');
  assert.equal(backend.agentTarget('local').instance, 'local');
  assert.equal(backend.agentTarget('gemma-4-31b-it'), null);
  const post = (route, model = id) => backend.api('/api/chat', {
    method: 'POST', body: JSON.stringify({cloud_model:model})
  }, route);
  await assert.rejects(post(backend.cloudLive()), /маршрут недоступен/);
  await assert.rejects(post(target, 'gemma-4-31b-it'), /маршрут недоступен/);
  await post(target);
  assert.equal(probes, 1);
  assert.equal(backend.chatTarget().instance,'local');
  source = 'community';
  await backend.refreshCloud(true, true);
  await assert.rejects(post(target), /маршрут недоступен/);
  const previous = backend.agentTarget(id);
  account.epoch++;
  account.owner = 'second';
  await backend.refreshCloud(true, true);
  await assert.rejects(post(previous), /маршрут недоступен/);
  account.owner = null;
  assert.equal(backend.agentTarget(id), null);
  assert.equal(backend.agentTarget('local'), null);
  assert.deepEqual(posts, [id]);
});
