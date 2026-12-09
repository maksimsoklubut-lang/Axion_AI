import test from 'node:test';
import assert from 'node:assert/strict';
import {GUEST_GEMMA_IDS,isGuestGemma,canSelect,outputCap} from '../src/workspace/registry.js';
test('guest route allows only two exact Gemma IDs',()=>{const route={guest:true,provider:'gemini',models:GUEST_GEMMA_IDS,max_tokens:2048};for(const id of GUEST_GEMMA_IDS){assert.equal(isGuestGemma(id),true);assert.equal(canSelect(id,route),true);assert.equal(outputCap(id,route),2048);}for(const id of ['auto','local','gemini-4-hydrogen','glm-4.7-flash','nv:a/b','or:a/b:free','gemma-4-31b-it:free'])assert.equal(canSelect(id,route),false);assert.equal(canSelect('auto',{provider:'gemini'}),true);});
