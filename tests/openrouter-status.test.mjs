
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOpenRouterFailure,activeBackoff,appliesToFailure,keySourceName,failureText} from '../src/openrouter-status.js';
const a='or:example/a:free',b='or:example/b:free',now=1800000000000;
test('confirmed account-rate reset affects models on the same source only',()=>{
  const f=parseOpenRouterFailure(429,{error:'openrouter_error',kind:'account_rate',retry_at:now+60000},a,'community',now);
  assert.equal(f.confirmed,true);
  assert.equal(activeBackoff(f,b,'community',now),true);
  assert.equal(activeBackoff(f,a,'server',now),false);
  assert.equal(activeBackoff(f,a,'community',now+60000),false);
  assert.equal(activeBackoff(f,'glm-4.7-flash','community',now),false);
});
test('unknown 429 does not pretend to know account quota',()=>{
  const f=parseOpenRouterFailure(429,{error:'openrouter_error'},a,'personal',now);
  assert.equal(f.retryAt,now+30000);
  assert.equal(f.confirmed,false);
  assert.equal(activeBackoff(f,b,'personal',now),false);
  assert.match(failureText(f,now),/Локальная пауза/);
});
test('unrelated errors and budget do not trigger credential rotation',()=>{
  assert.equal(parseOpenRouterFailure(429,{error:'user_quota'},a,'server',now),null);
  const f=parseOpenRouterFailure(402,{error:'openrouter_error'},a,'server',now);
  assert.equal(f.retryAt,null);
  assert.equal(appliesToFailure(f,b,'server',now),true);
  assert.equal(activeBackoff(f,a,'server',now),false);
  assert.equal(keySourceName('secret'), '');
  assert.equal(keySourceName('__proto__'), '');
});
