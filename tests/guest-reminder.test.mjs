import test from 'node:test';
import assert from 'node:assert/strict';
import {createGuestReminder,guestDiagnostic} from '../src/guest-reminder.js';
test('every fifth completion, across reloads, without locking',()=>{
 const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};
 const a=createGuestReminder(storage);
 for(let i=1;i<=4;i++)assert.equal(a.completed(),false);
 const b=createGuestReminder(storage);
 assert.equal(b.completed(),true);
 for(let i=6;i<=10;i++)assert.equal(b.completed(),i===10);
});
test('storage unavailable still counts in memory',()=>{
 const a=createGuestReminder({getItem(){throw Error()},setItem(){throw Error()}});
 for(let i=1;i<=10;i++)assert.equal(a.completed(),i%5===0);
});
test('diagnostics distinguish setup failures',()=>{
 assert.match(guestDiagnostic(401),/JWT/);
 assert.match(guestDiagnostic(404),/не найдена/);
 assert.match(guestDiagnostic(503,'guest_disabled'),/отключён/);
});
