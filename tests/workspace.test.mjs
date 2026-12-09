import test from 'node:test';
import assert from 'node:assert/strict';
import { canSelect, cloudIds, modelName, models, cloudRequestModel, outputCap } from '../src/workspace/registry.js';
import { Backend } from '../src/service.js';

test('model catalog distinguishes known models from confirmed execution routes', () => {
  assert.equal(new Set(models.map((model) => model.id)).size, 7);
  assert.equal(canSelect('auto', null), true);
  assert.equal(canSelect('local', null), false);
  assert.equal(canSelect('local', { provider: 'kaggle' }), true);
  for (const id of cloudIds) {
    assert.ok(modelName(id));
    assert.equal(canSelect(id, { provider: 'gemini', models: [id] }), true);
    assert.equal(canSelect(id, { provider: 'gemini', models: [] }), false);
    assert.equal(canSelect(id, { provider: 'kaggle' }), false);
  }
  assert.equal(canSelect('unknown', { provider: 'gemini', models: cloudIds }), false);
});

test('route expiry between session lookup and sending leaves the request unsent', async () => {
  const target = {
    provider: 'gemini',
    instance: 'cloud',
    base: 'https://test.supabase.co/functions/v1/smart-worker',
  };
  let validRoute = target;
  const adapter = {
    account: () => ({ owner: 'first', epoch: 1 }),
    live: () => null,
    cloudLive: () => validRoute,
    config: { supabaseUrl: 'https://test.supabase.co', publishableKey: 'fixture' },
    db: {
      auth: {
        getSession: async () => {
          validRoute = null;
          return { data: { session: { user: { id: 'first' } } } };
        },
      },
    },
  };
  await assert.rejects(
    Backend.prototype.cloudApi.call(adapter, '/api/chat', { method: 'POST' }, target),
    /маршрут изменился/,
  );
});

test('GLM single catalog entry, thinking compatibility and output ceiling', () => {
  assert.deepEqual(cloudIds.filter(id => id.startsWith('glm-')), ['glm-4.7-flash']);
  const target = { provider: 'gemini', models: ['glm-4.7-flash'], max_tokens: 4096 };
  assert.equal(cloudRequestModel('glm-4.7-flash', target, 'medium'), 'glm-4.7-flash');
  assert.equal(cloudRequestModel('glm-4.7-flash', {...target, legacyGlmThinking: true}, 'medium'), 'glm-4.7-flash-thinking');
  assert.equal(cloudRequestModel('glm-4.7-flash', {...target, legacyGlmThinking: true}, 'off'), 'glm-4.7-flash');
  assert.equal(modelName('glm-4.7-flash-thinking'), 'GLM-4.7-Flash');
  assert.equal(outputCap('glm-4.7-flash', target), 131072);
  assert.equal(outputCap('gemini-3.5-flash-lite', target), 4096);
});
