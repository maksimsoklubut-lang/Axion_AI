import test from 'node:test';
import assert from 'node:assert/strict';
import {keyProvider,routeKeySource,parseOpenRouterFailure,activeBackoff,failureText} from '../src/openrouter-status.js';
test('Google quota is isolated from OpenRouter and existing Axion limits',()=>{
  const n=1800000000000,g='gemini-3.5-flash-lite',o='or:a/b:free';
  const f=parseOpenRouterFailure(429,{error:'google_error',retry_at:n+60000},g,'personal',n);
  assert.equal(f.provider,'google');assert.equal(f.confirmed,true);
  assert.equal(activeBackoff(f,g,'personal',n),true);
  assert.equal(activeBackoff(f,o,'personal',n),false);
  assert.equal(activeBackoff(f,g,'community',n),false);
  assert.equal(parseOpenRouterFailure(429,{error:'user_quota'},g,'server',n),null);
  assert.equal(routeKeySource(g,{googleSource:'personal',openrouterSource:'server'}),'personal');
  assert.equal(routeKeySource(o,{googleSource:'personal',openrouterSource:'server'}),'server');
  assert.equal(keyProvider('glm-4.7-flash'),null);
  assert.match(failureText(f,n),/Google AI Studio/);
});
