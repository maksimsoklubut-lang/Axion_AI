import test from 'node:test';
import assert from 'node:assert/strict';
import {validPassword,authMessage,callbackURL} from '../src/email-auth.js';
test('email password policy and fixed callback path',()=>{assert.equal(validPassword('abcdefgh'),true);assert.equal(validPassword('1234567'),false);assert.equal(validPassword('x'.repeat(129)),false);const loc={origin:'https://maksimsoklubut-lang.github.io',pathname:'/Axion_AI/'};assert.equal(callbackURL(loc,'signup'),loc.origin+loc.pathname);assert.equal(callbackURL(loc,'recovery'),loc.origin+loc.pathname+'?axion_auth=recovery');});
test('errors do not expose raw provider message',()=>{assert.match(authMessage({code:'email_not_confirmed',message:'secret'},'signin'),/Подтвердите/);assert.match(authMessage({status:429},'signup'),/много попыток/);assert.ok(!authMessage({message:'secret'},'signup').includes('secret'));});
