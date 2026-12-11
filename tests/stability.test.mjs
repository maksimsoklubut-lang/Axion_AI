import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudFailureText,incompleteText,safeTrace} from '../src/cloud-stability.js';
import {requestMessages} from '../src/data.js';
test('safe diagnostics distinguish token, provider and Supabase errors',()=>{
 assert.match(cloudFailureText({error:'zai_error',upstream_status:404,provider_code:'1211'}),/Z.ai.*HTTP 404.*1211/);
 assert.match(cloudFailureText({error:'openrouter_error',upstream_status:404}),/маршрута/);
 assert.match(cloudFailureText({error:'google_error',upstream_status:400}),/HTTP 400/);
 assert.match(cloudFailureText({},546),/Supabase.*546/);
 assert.match(cloudFailureText({error:'stream_timeout'}),/лимит времени/);
 assert.match(incompleteText('MAX_TOKENS'),/Бюджет токенов/);
 assert.match(incompleteText('SAFETY'),/безопасности/);
 assert.equal(safeTrace('secret-value'),'');
 assert.ok(!cloudFailureText({error:'zai_error',upstream_status:400,provider_code:'secret-value',message:'secret-value'}).includes('secret-value'));
});
test('partial response enters context only after explicit continuation',()=>{
 const target={instance:'test'},messages=[{role:'user',content:'original'},{role:'assistant',content:'partial',incomplete:true},{role:'user',content:'continue'}];
 assert.equal(requestMessages(messages,target).length,1);
 messages[1].continued=true;
 assert.deepEqual(requestMessages(messages,target).map(x=>x.content),['original','partial','continue']);
 assert.equal(messages[1].incomplete,true);
});
test('guest history fits public endpoint maximum',()=>{
 const messages=Array.from({length:79},(_,i)=>({role:i%2?'assistant':'user',content:String(i)}));
 assert.equal(requestMessages(messages,{guest:true,instance:'guest'}).length,39);
});
