import test from 'node:test';
import assert from 'node:assert/strict';
import { canSelect, cloudIds, modelName, models, cloudRequestModel, outputCap, explorerModels, supportsThinking, advancedGoogleIds, isAdvancedGoogle, thinkingModes, normalizeThinking, excludedOpenRouterModel } from '../src/workspace/registry.js';
import { Backend } from '../src/service.js';

test('model catalog distinguishes known models from confirmed execution routes', () => {
  assert.equal(new Set(models.map((model) => model.id)).size, 11);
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

test('OpenRouter catalog and output limits depend on server route',()=>{
  const id='or:example/model:free', m={id,name:'Free example',max_tokens:8000,reasoning:true};
  const route={provider:'gemini',models:[id],openrouterModels:[m],max_tokens:4096};
  assert.equal(canSelect(id,route),true);
  assert.equal(canSelect(id,null),false);
  assert.equal(explorerModels(route).find(x=>x.id===id).name,m.name);
  assert.equal(outputCap(id,route),8000);
  assert.equal(supportsThinking(id,route),true);
  assert.equal(modelName(id,route),m.name);
  assert.equal(explorerModels(null).some(x=>x.id===id),false);
});

test('advanced Google models require a confirmed route and keep the existing output cap',()=>{
  assert.equal(advancedGoogleIds.length,4);
  for(const id of advancedGoogleIds) {
    assert.equal(isAdvancedGoogle(id),true);
    assert.ok(modelName(id));
    assert.equal(canSelect(id,{provider:'gemini',models:[]}),false);
    assert.equal(canSelect(id,{provider:'gemini',models:[id]}),true);
    assert.equal(outputCap(id,{max_tokens:4096}),4096);
  }
  assert.equal(isAdvancedGoogle('gemini-3.5-flash-lite'),false);
});

test('adaptive thinking modes follow server capabilities',()=>{
  const route={provider:'gemini',routerVersion:11,googleThinkingLevels:{"gemini-3-flash-preview":["minimal","low","medium","high"],"gemini-3.6-flash":["minimal","low","medium","high"],"gemini-3.8-flash":["low","medium","high"],"gemini-4-hydrogen":["low","medium","high","xhigh"],"gemini-3.5-flash-lite":["minimal","low","medium","high"],"gemini-3.1-flash-lite":["minimal","low","medium","high"],"gemma-4-26b-a4b-it":["minimal","high"],"gemma-4-31b-it":["minimal","high"]},openrouterModels:[{id:'or:a/b:free',thinking_modes:['auto','low','high'],reasoning:true}]};
  assert.deepEqual(thinkingModes('gemini-4-hydrogen',route),['auto','low','medium','high','xhigh']);
  assert.deepEqual(thinkingModes('gemma-4-31b-it',route),['auto','minimal','high']);
  assert.deepEqual(thinkingModes('glm-4.7-flash',route),['off','on']);
  assert.deepEqual(thinkingModes('or:a/b:free',route),['auto','low','high']);
  assert.equal(normalizeThinking('gemini-4-hydrogen',route,'off'),'auto');
  assert.equal(normalizeThinking('gemini-3.8-flash',route,'minimal'),'auto');
  assert.deepEqual(thinkingModes('gemini-3.8-flash',{provider:'gemini'}),['auto']);
  assert.deepEqual(thinkingModes('local',{provider:'kaggle'}),['off','light','medium','high','xhigh']);
});

test('redundant OpenRouter Gemma 4 models are hidden and unselectable; Google routes remain',()=>{
  const removed=['or:google/gemma-4-26b-a4b-it:free','or:google/gemma-4-31b-it:free'];
  const retained=['gemma-4-26b-a4b-it','gemma-4-31b-it','or:google/gemma-4-12b-it:free','or:other/model:free'];
  const route={provider:'gemini',models:[...removed,...retained],openrouterModels:[...removed,...retained.filter(id=>id.startsWith('or:'))].map(id=>({id,name:id,max_tokens:4096}))};
  for(const id of removed){
    assert.equal(excludedOpenRouterModel(id),true);
    assert.equal(canSelect(id,route),false);
    assert.equal(explorerModels(route).some(m=>m.id===id),false);
  }
  for(const id of retained){
    assert.equal(excludedOpenRouterModel(id),false);
    assert.equal(canSelect(id,route),true);
    assert.equal(explorerModels(route).some(m=>m.id===id),true);
  }
});

test('removed NVIDIA direct routes cannot be selected even with stale catalog',()=>{
 const id='nv:deepseek-ai/deepseek-v4-pro';
 const route={provider:'gemini',models:[id],nvidiaModels:[{id,name:'DeepSeek V4 Pro',max_tokens:16384}]};
 assert.equal(canSelect(id,route),false);
 assert.equal(explorerModels(route).some(m=>m.id===id),false);
});

test('new router advertises bounded generation budgets',()=>{
 const target={provider:'gemini',outputCaps:{'gemini-3.5-flash-lite':16384,'gemma-4-31b-it':8192,'glm-4.7-flash':8192},max_tokens:4096};
 assert.equal(outputCap('gemini-3.5-flash-lite',target),16384);
 assert.equal(outputCap('glm-4.7-flash',target),8192);
 assert.equal(outputCap('gemma-4-31b-it',target),8192);
 assert.equal(outputCap('auto',target),8192);
});
