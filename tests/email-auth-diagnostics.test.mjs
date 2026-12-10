import test from 'node:test';
import assert from 'node:assert/strict';
import {authModes,authMessage,callbackURL,validPassword} from '../src/email-auth.js';
test('signup and signin diagnostics',()=>{
 assert.ok(authModes.includes('resend'));
 assert.match(authMessage({code:'invalid_credentials'},'signin'),/Неверный/);
 assert.match(authMessage({code:'email_not_confirmed'},'signin'),/повторно/);
 assert.match(authMessage({code:'email_address_not_authorized'},'signup'),/Custom SMTP/);
 assert.match(authMessage({status:500},'signup'),/HTTP 500/);
 assert.match(authMessage({status:429},'resend'),/Слишком много/);
 assert.match(authMessage({status:504},'forgot'),/SMTP/);
 assert.ok(!authMessage({message:'secret-value',status:500},'signup').includes('secret-value'));
 assert.equal(callbackURL({origin:'https://example.com',pathname:'/Axion_AI/'},'recovery'),'https://example.com/Axion_AI/?axion_auth=recovery');
 assert.equal(validPassword('short'),false);
});
