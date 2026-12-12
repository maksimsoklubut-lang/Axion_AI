import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, budget, execute, context } from '../src/agent/runtime.js';
import { createProvider } from '../src/agent/provider.js';
import { Backend } from '../src/service.js';
import {
  bytesOf,
  registry,
  verifyFiles,
  approvalNeeded,
  validateCall,
} from '../src/agent/tools.js';
import { readDefaults, taskOptions } from '../src/agent/preferences.js';
import { modeFor } from '../src/agent/modes.js';
import { encodeDecision, nativeBody } from '../supabase/functions/axion-gemini/agent-native.ts';
function harness(goal = 'Prepare answer.md', n = 5) {
  let saved = {
    id: 'task',
    rev: 0,
    state: initial(goal, budget('custom', n), { research: false, repo: '' }, 'local'),
  };
  const store = {
    async get() {
      return structuredClone(saved);
    },
    async commit(row, state) {
      assert.equal(row.rev, saved.rev);
      saved = { ...row, rev: row.rev + 1, state: structuredClone(state) };
      Object.assign(row, structuredClone(saved));
    },
  };
  return {
    store,
    get row() {
      return structuredClone(saved);
    },
    get state() {
      return structuredClone(saved.state);
    },
  };
}
const plan = ['Read input', 'Create report', 'Verify'];
const call = (step, tool, args, opts = {}) => ({
  plan,
  outputs: ['answer.md'],
  step,
  tool,
  args,
  ...opts,
});
function drive(h, replies, opts = {}) {
  let i = 0;
  const provider = {
    maxOutput: 100,
    prepare: (s) => JSON.stringify(context(s, '')),
    async next(prompt, signal) {
      signal.throwIfAborted();
      const reply = replies[i++];
      const text = typeof reply === 'function' ? reply(JSON.parse(prompt)) : reply;
      return {
        text: typeof text === 'string' ? text : JSON.stringify(text),
        tokens: 12,
        model: 'fixture',
      };
    },
  };
  return execute({
    row: h.row,
    store: h.store,
    provider,
    signal: new AbortController().signal,
    ...opts,
  });
}
test('real workspace tools, error-driven replanning, previous observations and verified outputs', async () => {
  const h = harness();
  const done = await drive(h, [
    call(1, 'file.read', { path: 'missing.txt', offset: 0 }),
    (ctx) => {
      assert.match(ctx.lastError, /не найден/);
      return call(1, 'project.list', {});
    },
    (ctx) => {
      assert.equal(ctx.observations.at(-1).ok, true);
      return call(2, 'file.write', { path: 'answer.md', text: 'Отчёт ✓' });
    },
    call(3, 'finish', { summary: 'Файл подготовлен.' }),
  ]);
  assert.equal(done.status, 'completed');
  assert.equal(new TextDecoder().decode(bytesOf(h.state.files['answer.md'])), 'Отчёт ✓');
  assert.equal(done.usage.requests, 4);
  assert.deepEqual(
    done.log.map((e) => e.ok),
    [false, true, true],
  );
  await verifyFiles(done);
});
test('checkpoint survives reload; replacement requires approval, spent calls are retained', async () => {
  const h = harness();
  const spec = { plan: ['Create report', 'Verify'] };
  const paused = await drive(h, [
    call(1, 'file.write', { path: 'answer.md', text: 'draft' }, spec),
    call(1, 'file.replace', { path: 'answer.md', find: 'draft', replacement: 'final' }, spec),
  ]);
  assert.equal(paused.status, 'waiting_for_approval');
  assert.equal(h.state.files['answer.md'].data, 'draft');
  await drive(h, []);
  assert.equal(h.state.usage.requests, 2);
  const done = await drive(h, [call(2, 'finish', { summary: 'Ready' }, spec)], { approved: true });
  assert.equal(done.status, 'completed');
  assert.equal(done.files['answer.md'].data, 'final');
  assert.equal(done.usage.requests, 3);
});
test('only a different model can recover malformed decisions within the original budget', async () => {
  const h = harness('Prepare answer.md', 8);
  const spec = { plan: ['Save', 'Verify'] };
  const invalid = Array(3).fill('<private-invalid>');
  const failed = await drive(h, [
    call(1, 'file.write', { path: 'answer.md', text: 'ок' }, spec),
    ...invalid,
  ]);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.usage.requests, 4);
  assert.equal(failed.files['answer.md'].data, 'ок');
  assert.ok(!JSON.stringify(h.state).includes('private-invalid'));
  for (const model of ['local', 'auto', 'fixture', undefined])
    await assert.rejects(drive(h, [], { model }), /другую модель/);
  await h.store.commit(h.row, { ...h.state, nextModel: 'other' });
  const done = await drive(
    h,
    [
      (ctx) => {
        assert.deepEqual(ctx.completedSteps, [1]);
        return call(2, 'finish', { summary: 'OK' }, spec);
      },
    ],
    { model: 'other' },
  );
  assert.equal(done.status, 'completed');
  assert.equal(done.log.length, 1);
  assert.equal(done.usage.requests, 5);
  assert.ok(done.usage.reserved > failed.usage.reserved);
  assert.equal(done.nextModel, undefined);
  assert.equal(done.modelHistory.length, 1);
  const exhausted = harness('Prepare answer.md', 3);
  await drive(exhausted, invalid);
  await assert.rejects(drive(exhausted, [], { model: 'other' }), /завершена/);
});
test('preflight failures release the reservation, a lost response stays spent on both routes', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    sent.push(url);
    throw Error('response lost');
  });
  const base = 'https://fixture.supabase.co';
  const local = { base: 'https://compute.axion.test', instance: 'local' };
  const cloud = {
    base: base + '/functions/v1/smart-worker',
    provider: 'gemini',
    instance: 'cloud',
  };
  const service = Object.assign(Object.create(Backend.prototype), {
    config: { supabaseUrl: base },
    account: () => ({ owner: 'a', epoch: 1 }),
    live: () => local,
    cloudLive: () => cloud,
    db: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'a' }, access_token: 'fixture' } },
        }),
      },
    },
    set() {},
  });
  const h = harness();
  const provider = createProvider(service, local, {}, 'local');
  const blocked = await drive(h, [], { provider });
  assert.equal(blocked.status, 'paused');
  assert.deepEqual(sent, [local.base + '/api/account']);
  assert.equal(blocked.usage.requests + blocked.usage.iterations + blocked.usage.reserved, 0);
  service.scope = { epoch: 1, target: local, value: 'scope' };
  const lost = await drive(h, [], { provider });
  assert.equal(lost.usage.requests, 1);
  assert.ok(lost.usage.reserved > 0);
  const model = 'gemini-3.1-flash-lite';
  const remote = createProvider(service, cloud, { cloud_model: model }, model);
  const rejected = await drive(h, [], { provider: remote, model });
  assert.equal(rejected.usage.requests, 1);
  assert.equal(rejected.usage.reserved, lost.usage.reserved);
  service.live = () => null;
  const remoteLost = await drive(h, [], { provider: remote, model });
  assert.equal(remoteLost.usage.requests, 2);
  assert.deepEqual(sent, [local.base + '/api/account', local.base + '/api/chat', cloud.base]);
});
test('a new model sees completed steps beyond the last five observations, including after replanning', async () => {
  const h = harness('Prepare answer.md', 15);
  const labels = ['Draft', 'Notes', 'Sources', 'Check', 'Parse', 'Save', 'Edit', 'Verify'];
  const spec = { plan: labels };
  const files = ['answer.md', 'a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'];
  const pending = await drive(h, [
    ...files.map((path, i) => call(i + 1, 'file.write', { path, text: 'draft' }, spec)),
    call(7, 'file.replace', { path: 'answer.md', find: 'draft', replacement: 'ready' }, spec),
  ]);
  assert.equal(pending.status, 'waiting_for_approval');
  const revised = context({ ...pending, plan: ['New step', 'Draft', 'Edit'] });
  assert.deepEqual(revised.completedSteps, [2]);
  const done = await drive(
    h,
    [
      (ctx) => {
        assert.equal(ctx.observations.length, 5);
        assert.deepEqual(ctx.completedSteps, [1, 2, 3, 4, 5, 6, 7]);
        return call(8, 'finish', { summary: 'Ready' }, spec);
      },
    ],
    { approved: true, model: 'second' },
  );
  assert.equal(done.status, 'completed');
  assert.equal(done.files['answer.md'].data, 'ready');
  assert.equal(done.usage.requests, 8);
  assert.equal(done.log.length, 7);
});
test('premature text, missing artifacts, invalid arguments and exhausted budgets never complete', async () => {
  const h = harness('Prepare answer.md', 2);
  const s = await drive(h, [
    call(3, 'finish', { summary: 'Done!' }),
    call(1, 'file.write', { path: '../answer.md', text: 'unsafe' }),
  ]);
  assert.equal(s.status, 'failed');
  assert.equal(s.usage.requests, 2);
  assert.deepEqual(s.files, {});
  const malformed = harness();
  const out = await drive(malformed, ['invalid', 'invalid', 'invalid']);
  assert.equal(out.status, 'failed');
  assert.equal(out.usage.requests, 3);
});
test('stop aborts pending request, with durable cancellation and no file writes', async () => {
  const h = harness();
  const abort = new AbortController();
  const provider = {
    maxOutput: 100,
    prepare: () => 'request',
    async next() {
      abort.abort('cancel');
      throw Error('stop');
    },
  };
  const s = await drive(h, [], { provider, signal: abort.signal });
  assert.equal(s.status, 'cancelled');
  assert.equal(s.usage.requests, 1);
  assert.deepEqual(s.files, {});
});
test('research disabled by default; arbitrary external destination cannot become a tool', async () => {
  const h = harness();
  const result = await drive(h, [
    call(1, 'web.search', { query: 'x' }),
    call(1, 'http.fetch', { url: 'https://example.test' }),
    call(1, 'github.read', { path: 'README.md' }),
  ]);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.sources, []);
});
test('detects loops; corrupt files fail independent verification', async () => {
  const h = harness();
  const c = call(1, 'project.list', {});
  assert.equal((await drive(h, [c, c, c])).status, 'failed');
  const s = h.state;
  await registry.get('file.write').handler(s, { path: 'answer.md', text: 'ok' });
  s.files['answer.md'].data = 'no';
  await assert.rejects(verifyFiles(s), /проверку/);
});
test('JSON, CSV and actual ZIP bytes are handled deterministically', async () => {
  const s = harness().state;
  await registry.get('file.write').handler(s, { path: 'table.csv', text: 'a,b\n1,"2,3"' });
  const summary = registry.get('data.inspect').handler(s, { path: 'table.csv' });
  assert.equal(summary.records, 2);
  await assert.rejects(
    registry.get('file.write').handler(s, { path: 'bad.json', text: 'not json' }),
  );
  await registry.get('archive.zip').handler(s, { path: 'data.zip', files: ['table.csv'] });
  const bytes = bytesOf(s.files['data.zip']);
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
});
test('mode selection, no agents for guests and strict native proposal envelope', () => {
  assert.equal(modeFor('auto', 'создай файл notes.md', 'A', true), 'agent');
  assert.equal(modeFor('agent', 'notes.md', null, true), 'chat');
  assert.equal(modeFor('think', 'x', 'A', false), 'chat');
  assert.equal(nativeBody(false).toolConfig.functionCallingConfig.mode, 'ANY');
  assert.deepEqual(
    JSON.parse(encodeDecision('axion_step', { ...call(1, 'project.list', {}), args_json: '{}' }))
      .args,
    {},
  );
  assert.throws(() => encodeDecision('other', {}));
  assert.throws(() => budget('custom', 31));
});

test('GitHub publication accepts verified documents only and reconciles an existing PR', async () => {
  const { artifacts, publish } = await import('../supabase/functions/agent-github/publish.ts');
  const h = harness();
  const state = h.state;
  state.outputs = ['answer.md'];
  state.status = 'completed';
  state.permissions.repo = 'sample/docs';
  await registry.get('file.write').handler(state, { path: 'answer.md', text: 'Approved' });
  const id = '12345678-1234-4234-8234-123456789012',
    f = await artifacts({ id, state }, 'sample/docs');
  assert.equal(f[0].path, 'axion-results/' + id + '/answer.md');
  const calls = [];
  const api = async (method, path) => {
    calls.push(method);
    return path.includes('/pulls?') ? [{ number: 8, body: 'marker' }] : { default_branch: 'main' };
  };
  assert.equal(await publish(api, 'sample/docs', id, f, 'marker'), 8);
  assert.deepEqual(calls, ['GET', 'GET']);
  state.outputs = ['program.js'];
  await assert.rejects(artifacts({ id, state }, 'sample/docs'), /documents_only/);
});

test('a late checkpoint acknowledgement cannot start a request after the time limit', async (t) => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const h = harness();
  const task = h.row;
  task.state.limits.timeMs = 10000;
  const store = {
    ...h.store,
    async commit(row, next) {
      await h.store.commit(row, next);
      if (next.usage.requests === 1) now += 11000;
    },
  };
  let calls = 0;
  const provider = {
    maxOutput: 100,
    prepare: () => 'prompt',
    next() {
      calls++;
    },
  };
  const final = await execute({ row: task, store, provider, signal: new AbortController().signal });
  assert.equal(final.status, 'failed');
  assert.equal(calls, 0);
  assert.equal(final.usage.requests, 0);
  assert.equal(final.usage.reserved, 0);
});

test('a concurrent checkpoint conflict stops the old executor before any follow-up writes', async () => {
  const h = harness();
  let writes = 0;
  const store = {
    ...h.store,
    async commit(row, state) {
      if (++writes >= 2) throw Error('revision conflict');
      await h.store.commit(row, state);
    },
  };
  let calls = 0;
  const provider = {
    maxOutput: 100,
    prepare: () => 'prompt',
    next() {
      calls++;
    },
  };
  await assert.rejects(
    execute({ row: h.row, store, provider, signal: new AbortController().signal }),
    /revision conflict/,
  );
  assert.equal(writes, 2);
  assert.equal(calls, 0);
});

for (const [policy, prompts] of [
  ['ask', 2],
  ['safe', 1],
  ['all', 0],
]) {
  test('saved approval policy governs actual tool execution: ' + policy, async () => {
    const h = harness();
    const row = h.row;
    row.state.permissions.approval = policy;
    await h.store.commit(row, row.state);
    const spec = { plan: ['Save', 'Verify'] };
    const replies = [
      call(1, 'file.write', { path: 'answer.md', text: 'one' }, spec),
      call(1, 'file.replace', { path: 'answer.md', find: 'one', replacement: 'two' }, spec),
      call(2, 'finish', { summary: 'Saved' }, spec),
    ];
    let pauses = 0;
    let state = await drive(h, replies);
    while (state.status === 'waiting_for_approval') {
      assert.ok(++pauses <= prompts);
      const used = state.usage.requests;
      const resume = await drive(h, [], { model: 'second' });
      assert.equal(resume.model, state.model);
      assert.equal(resume.usage.requests, used);
      state = await drive(h, replies.slice(used), { approved: true, model: 'second' });
    }
    assert.equal(pauses, prompts);
    assert.equal(state.status, 'completed');
    assert.equal(state.files['answer.md'].data, 'two');
    assert.equal(state.usage.requests, 3);
    assert.equal(state.log.length, 2);
    if (prompts)
      assert.deepEqual(
        state.modelHistory.map((e) => [e.from, e.to]),
        [['local', 'second']],
      );
    // The policy never grants tools outside the user's selected scope.
    assert.throws(() => validateCall(state, { tool: 'github.read', args: { path: 'README.md' } }));
    assert.throws(() => validateCall(state, { tool: 'web.search', args: { query: 'Axion' } }));
    assert.equal(
      approvalNeeded(registry.get('web.read'), state, { title: 'Earth' }, true),
      policy === 'ask',
    );
  });
}
test('legacy checkpoints prompt for overwrites; defaults are isolated and validated', () => {
  const h = harness();
  const state = h.state;
  state.notes = 'saved';
  assert.equal(approvalNeeded(registry.get('project.note'), state, { text: 'replacement' }), true);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => storage.get(key) || null },
  });
  try {
    assert.equal(readDefaults('a').approval, 'safe');
    storage.set(
      'axion-v5:a:agent-defaults',
      JSON.stringify({ approval: 'all', profile: 'balanced' }),
    );
    assert.equal(taskOptions(readDefaults('a')).limits.steps, 15);
    assert.equal(readDefaults('a').approval, 'all');
    assert.equal(readDefaults('b').approval, 'safe');
    assert.equal(readDefaults(null).approval, 'safe');
    storage.set(
      'axion-v5:b:agent-defaults',
      JSON.stringify({ approval: 'all', profile: 'invalid' }),
    );
    assert.equal(readDefaults('b').approval, 'safe');
    assert.throws(() => taskOptions({ ...readDefaults('a'), repo: 'https://example.org' }));
  } finally {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  }
});
