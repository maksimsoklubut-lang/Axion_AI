import {nativeBody,encodeDecision} from './agent-native.ts';
// Axion cloud fallback. No keys or user messages are logged.
const origin = 'https://maksimsoklubut-lang.github.io';
const models = {
  'gemini-3-flash-preview': 'Gemini 3 Flash Preview',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
  'gemma-4-26b-a4b-it': 'Gemma 4 26B-A4B',
  'gemma-4-31b-it': 'Gemma 4 31B',
  'glm-4.7-flash': 'GLM-4.7-Flash',
} as const;
type Model = keyof typeof models;
const advancedGoogleModels = new Set<string>(['gemini-3-flash-preview','gemini-3.6-flash','gemini-3.8-flash','gemini-4-hydrogen']);
function advancedGoogleEnabled() {
  return env('AXION_GOOGLE_ADVANCED_MODELS_ENABLED')==='true' && env('AXION_GOOGLE_TERMS_CONFIRMED')==='true';
}
function quotaModel(model: string) {
  // Shared existing Flash-Lite budget, not additional quota or a change to the actual upstream model.
  return advancedGoogleModels.has(model)?'gemini-3.5-flash-lite':model;
}
function chooseModel(requested: unknown, estimate: number): Model | null {
  if (requested === 'glm-4.7-flash-thinking') return 'glm-4.7-flash'; // old frontend
  if (requested === undefined) return 'gemini-3.5-flash-lite'; // old frontend
  if (requested === 'auto') {
    // Context-length heuristic, not a quality classifier or quota bypass.
    return estimate <= 3000 ? 'gemma-4-26b-a4b-it' :
      estimate <= 10000 ? 'gemma-4-31b-it' : 'gemini-3.5-flash-lite';
  }
  return typeof requested === 'string' && Object.hasOwn(models, requested) ? requested as Model : null;
}
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
function env(name: string) { return Deno.env.get(name) || ''; }
// Axion caps, not claims about provider capabilities. Configured budgets may lower them.
function chatCap(model: string) {
  const ceiling=model.startsWith('glm-')?8192:model.startsWith('gemma-')?8192:16384;
  const name=model.startsWith('glm-')?'AXION_ZAI_MAX_OUTPUT_TOKENS':'AXION_GOOGLE_MAX_OUTPUT_TOKENS';
  const n=Number(env(name));
  return Number.isInteger(n)&&n>=64?Math.min(n,ceiling):ceiling;
}
function providerCode(value: unknown) {
  const s=typeof value==='number'||typeof value==='string'?String(value):'';
  return /^\d{3,5}$/.test(s)?s:null;
}
function upstreamStatus(value: unknown, fallback=502) {
  const n=Number(value);
  return [400,401,402,403,404,408,413,422,429,500,502,503,504].includes(n)?n:fallback;
}
function responseStatus(status: number) {
  return [400,401,402,403,404,408,413,422,429,503,504].includes(status)?status:502;
}
function finishCode(value: unknown) {
  return typeof value==='string'&&['STOP','MAX_TOKENS','SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','OTHER','MALFORMED_FUNCTION_CALL','UNEXPECTED_TOOL_CALL','stop','length','content_filter','tool_calls','error'].includes(value)?value:'unknown';
}
function finishFailure(finish: string) {
  if(['MAX_TOKENS','length'].includes(finish))return 'output_limit';
  if(['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','content_filter'].includes(finish))return 'content_filtered';
  return 'empty_answer';
}

async function boundedBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw Error('body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 256000) throw Error('size');
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally { await reader.cancel().catch(() => {}); }
}

type KeySource = 'personal' | 'community' | 'server';
type KeyProvider = 'openrouter' | 'google';
const keyTable = 'axion_community_keys';
const metaFields = 'mode,updated_at,personal_attempts,community_attempts';
function donorId(provider: KeyProvider='openrouter') {
  const id = env(provider==='google'?'AXION_GOOGLE_COMMUNITY_DONOR_ID':'AXION_COMMUNITY_DONOR_ID');
  return env(provider==='google'?'AXION_GOOGLE_COMMUNITY_ENABLED':'AXION_OPENROUTER_COMMUNITY_ENABLED') === 'true' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : '';
}
function orEnabled() {
  return env('AXION_OPENROUTER_ENABLED') === 'true' && !!env('AXION_KEY_ENCRYPTION_KEY');
}
// Enable only after reviewing Gemini API terms, access eligibility, billing and privacy.
function googleEnabled() {
  return env('AXION_GOOGLE_KEYS_ENABLED')==='true' && env('AXION_GOOGLE_TERMS_CONFIRMED')==='true' && !!env('AXION_KEY_ENCRYPTION_KEY');
}
function managedEnabled(provider: KeyProvider) {return provider==='google'?googleEnabled():orEnabled();}
function tableFor(provider: KeyProvider) {return provider==='google'?'axion_google_keys':keyTable;}
function serverKey(provider: KeyProvider) {return env(provider==='google'?'GEMINI_API_KEY':'OPENROUTER_API_KEY');}
function keyAAD(owner: string,provider: KeyProvider) {return provider==='google'?'google:'+owner:owner;}
function bytes64(b: Uint8Array) { return btoa(String.fromCharCode(...b)); }
function from64(s: string) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function masterKey() {
  const raw = from64(env('AXION_KEY_ENCRYPTION_KEY'));
  if (raw.length !== 32) throw Error('master_key');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(value: string, owner: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:new TextEncoder().encode(owner)}, await masterKey(), new TextEncoder().encode(value));
  return bytes64(iv) + '.' + bytes64(new Uint8Array(result));
}
async function unseal(value: string, owner: string) {
  const [iv, cipher] = value.split('.');
  const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:from64(iv), additionalData:new TextEncoder().encode(owner)}, await masterKey(), from64(cipher));
  return new TextDecoder().decode(plain);
}
async function database(base: string, admin: string, path: string, method='GET', body?: unknown, prefer?: string) {
  const result = await fetch(base + '/rest/v1/' + path, {
    method, headers: {apikey:admin, Authorization:'Bearer '+admin, 'Content-Type':'application/json', ...(prefer ? {Prefer:prefer} : {})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)}), signal:AbortSignal.timeout(6000),
  });
  if (!result.ok) throw Error('key_database');
  const raw = await result.text();
  return raw ? JSON.parse(raw) : null;
}
async function keyMeta(base: string, admin: string, owner: string,provider: KeyProvider='openrouter') {
  const rows = await database(base, admin, tableFor(provider)+'?owner=eq.'+encodeURIComponent(owner)+'&select='+metaFields+(provider==='google'?',advanced_allowed':''));
  return rows[0] || null;
}
async function advancedAllowed(base:string,admin:string,owner:string,source:KeySource|null) {
  if(!advancedGoogleEnabled() || !source)return false;
  if(source==='server')return !!serverKey('google');
  if(!googleEnabled())return false;
  const id=source==='personal'?owner:donorId('google');
  if(!id || (source==='community' && id===owner))return false;
  const row=await keyMeta(base,admin,id,'google');
  return row?.advanced_allowed===true && (source==='community'?row.mode==='shared':['personal','shared'].includes(row.mode));
}
async function sourceOptions(base: string, admin: string, owner: string,provider: KeyProvider='openrouter'): Promise<KeySource[]> {
  const sources: KeySource[] = [];
  if (managedEnabled(provider)) {
    const own=await keyMeta(base,admin,owner,provider);
    if(own && ['personal','shared'].includes(own.mode))sources.push('personal');
    const donor=donorId(provider);
    if(donor && donor!==owner && (await keyMeta(base,admin,donor,provider))?.mode==='shared')sources.push('community');
  }
  if(serverKey(provider))sources.push('server');
  return sources;
}
async function availableSource(base: string, admin: string, owner: string,provider: KeyProvider='openrouter'): Promise<KeySource | null> {
  if(managedEnabled(provider)) {
    const own=await keyMeta(base,admin,owner,provider);
    if(own && ['personal','shared'].includes(own.mode))return 'personal';
    const donor=donorId(provider);
    if(donor && donor!==owner && (await keyMeta(base,admin,donor,provider))?.mode==='shared')return 'community';
  }
  return serverKey(provider)?'server':null;
}
// Only allow-listed metadata is returned, never upstream messages, keys or provider raw payloads.
const limitSources = new Set([
  'openrouter_free_tier_per_minute','openrouter_free_tier_per_day','openrouter_free_tier_daily',
  'openrouter_key_limit','openrouter_credits','openrouter_in_flight_budget',
  'upstream_provider_shared_pool','upstream_provider_account','upstream_provider_rate_limit',
]);
function retryInfo(headers: Headers | null, now = Date.now()) {
  const value = headers?.get('Retry-After')?.trim() || '';
  const reset = headers?.get('X-RateLimit-Reset')?.trim() || '';
  const retry = value ? /^\d+(?:\.\d+)?$/.test(value) ? now+Number(value)*1000 : Date.parse(value) : NaN;
  const raw = /^\d+$/.test(reset) ? Number(reset) : NaN;
  const resetAt = raw < 1e12 ? raw*1000 : raw;
  const candidates = [retry,resetAt].filter(n=>Number.isFinite(n) && n>now && n<=now+7*86400000);
  return candidates.length ? Math.max(...candidates) : null;
}
function orFailure(status: number, error: any, headers: Headers | null, source: KeySource | null) {
  const candidate = error?.metadata?.limit_source;
  const limit_source = typeof candidate === 'string' && limitSources.has(candidate) ? candidate : null;
  const kind = limit_source?.startsWith('openrouter_free_tier_') ? 'account_rate' :
    limit_source?.startsWith('upstream_provider_') ? 'provider_rate' :
    ['openrouter_key_limit','openrouter_credits','openrouter_in_flight_budget'].includes(limit_source || '') ? 'budget' :
    status === 429 ? 'rate_unknown' : status === 402 ? 'budget' :
    status === 401 || status === 403 ? 'access' : 'unavailable';
  const retry_at = [429,402,503].includes(status) ? retryInfo(headers) : null;
  return {error:'openrouter_error',upstream_status:status,kind,limit_source,retry_at,key_source:source};
}
function googleFailure(status: number,error: any,headers: Headers | null,source: KeySource | null) {
  const now=Date.now();
  const kind=status===429?'rate_unknown':status===402?'budget':
    status===401||status===403?'access':'unavailable';
  const delays=(Array.isArray(error?.details)?error.details:[]).filter((d:any)=>d?.['@type']==='type.googleapis.com/google.rpc.RetryInfo')
    .map((d:any)=>typeof d.retryDelay==='string' && /^\d+(?:\.\d+)?s$/.test(d.retryDelay)?Number(d.retryDelay.slice(0,-1))*1000:NaN)
    .filter((d:number)=>Number.isFinite(d)&&d>0&&d<=7*86400000);
  const retry=retryInfo(headers,now);
  const retry_at=[429,402,503].includes(status)?Math.max(retry||0,...delays.map((d:number)=>now+d))||null:null;
  return {error:'google_error',upstream_status:status,kind,limit_source:null,retry_at,key_source:source};
}
async function boundedError(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  try {
    let n=0, raw='';
    const decoder=new TextDecoder();
    while (true) {
      const {done,value}=await reader.read();
      if(done)break;
      n+=value.length;
      if(n>32768)return null;
      raw+=decoder.decode(value,{stream:true});
    }
    const body=JSON.parse(raw+decoder.decode());
    return body?.error || (body&&typeof body==='object'?{code:body.code}:null);
  } catch {return null;} finally {await reader.cancel().catch(()=>{});}
}
async function takeKey(base: string, admin: string, owner: string, source: KeySource,provider: KeyProvider='openrouter',advanced=false) {
  if (source === 'server') return serverKey(provider);
  if (!managedEnabled(provider)) return '';
  const donor = source === 'community' ? donorId(provider) : owner;
  if (!donor || (source === 'community' && donor === owner)) return '';
  const rows = await database(base, admin, (provider==='google'?(advanced?'rpc/axion_take_google_advanced_key':'rpc/axion_take_google_key'):'rpc/axion_take_openrouter_key'), 'POST',
    {p_owner:donor,p_requester:owner,p_shared:source==='community'});
  const row = rows?.[0];
  return row ? await unseal(row.ciphertext, keyAAD(donor,provider)) : '';
}
async function manageKey(req: Request, base: string, admin: string, owner: string,provider: KeyProvider='openrouter') {
  const google=provider==='google';
  const table=tableFor(provider);
  if(google && !googleEnabled()) return json({key:null,enabled:false,google_sources:[],google_source:null,community_enabled:false,community_pilot:false});
  if (req.method === 'POST') {
    let payload;
    try { payload = await boundedBody(req); } catch { return json({error:'invalid_body'},400); }
    const action = payload?.action;
    const filter = table+'?owner=eq.'+encodeURIComponent(owner);
    if (action === 'delete') {
      await database(base,admin,filter,'DELETE',undefined,'return=minimal');
    } else if (action === 'mode') {
      if (!['personal','shared','paused'].includes(payload.mode)) return json({error:'invalid_mode'},400);
      if (payload.mode === 'shared' && payload.share_consent !== true) return json({error:'consent_required'},400);
      if (google && payload.mode==='shared' && payload.billing_ack!==true) return json({error:'consent_required'},400);
      const old = await keyMeta(base,admin,owner,provider);
      if (!old) return json({error:'no_key'},404);
      await database(base,admin,filter,'PATCH',{mode:payload.mode,updated_at:new Date().toISOString()},'return=minimal');
    } else if (action === 'advanced' && google) {
      if(typeof payload.enabled!=='boolean')return json({error:'invalid_action'},400);
      if(payload.enabled && (!advancedGoogleEnabled() || payload.billing_ack!==true))return json({error:'consent_required'},400);
      if(!await keyMeta(base,admin,owner,provider))return json({error:'no_key'},404);
      await database(base,admin,filter,'PATCH',{advanced_allowed:payload.enabled,updated_at:new Date().toISOString()},'return=minimal');
    } else if (action === 'save') {
      if (!managedEnabled(provider)) return json({error:'provider_disabled'},503);
      if (google && payload.billing_ack!==true) return json({error:'consent_required'},400);
      const key = typeof payload.key === 'string' ? payload.key.trim() : '';
      if (google ? !/^[A-Za-z0-9_-]{20,200}$/.test(key) || key.startsWith('sk-or-') : !/^sk-or-v1-[A-Za-z0-9_-]{20,200}$/.test(key)) return json({error:'invalid_key'},400);
      const check = await fetch(google?'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1':'https://openrouter.ai/api/v1/key',{headers:google?{'x-goog-api-key':key}:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(6000),redirect:'error'});
      await check.body?.cancel().catch(()=>{});
      if (!check.ok) return json({error:'key_validation_failed'},check.status===401 || check.status===403 ? 400 : 502);
      await database(base,admin,table+'?on_conflict=owner','POST',
        {owner,ciphertext:await seal(key,keyAAD(owner,provider)),mode:'personal',updated_at:new Date().toISOString(),...(google?{advanced_allowed:false}:{})},
        'resolution=merge-duplicates,return=minimal');
    } else return json({error:'invalid_action'},400);
  }
  const sources=managedEnabled(provider)?await sourceOptions(base,admin,owner,provider):[];
  return json({key:await keyMeta(base,admin,owner,provider), enabled:managedEnabled(provider),
    [provider+'_sources']:sources,[provider+'_source']:sources[0] || null,
    ...(google?{advanced_enabled:advancedGoogleEnabled()}:{}),
    community_enabled:managedEnabled(provider) && donorId(provider)===owner, community_pilot:managedEnabled(provider) && !!donorId(provider)});
}
const GOOGLE_LEVELS = {"gemini-3-flash-preview":["minimal","low","medium","high"],"gemini-3.6-flash":["minimal","low","medium","high"],"gemini-3.8-flash":["low","medium","high"],"gemini-4-hydrogen":["low","medium","high","xhigh"],"gemini-3.5-flash-lite":["minimal","low","medium","high"],"gemini-3.1-flash-lite":["minimal","low","medium","high"],"gemma-4-26b-a4b-it":["minimal","high"],"gemma-4-31b-it":["minimal","high"]};
const OR_EFFORTS = ['none','minimal','low','medium','high','xhigh','max'];
function googleThinking(model: string, effort: unknown) {
  const levels = (GOOGLE_LEVELS as Record<string,string[]>)[model];
  if (!levels) return null;
  let mode = typeof effort === 'string' ? effort : 'auto';
  if(mode==='light')mode='low';
  if(mode==='off')mode=model.startsWith('gemma-')?'minimal':'auto';
  if(mode==='on' && model.startsWith('gemma-'))mode='high';
  if(mode==='auto')return null;
  if(!levels.includes(mode))return null;
  return {thinkingLevel:mode.toUpperCase(),includeThoughts:!(model.startsWith('gemma-')&&mode==='minimal')};
}
function orReasoningModes(m: any): string[] {
  const info=m.reasoning;
  if(info && typeof info==='object') {
    const modes=info.supported_efforts===null?OR_EFFORTS:Array.isArray(info.supported_efforts)?OR_EFFORTS.filter(e=>info.supported_efforts.includes(e)):[];
    return ['auto',...modes.filter(e=>e!=='none'||info.mandatory!==true).map(e=>e==='none'?'off':e),...(info.mandatory===false&&!modes.includes('none')?['off']:[])];
  }
  // Old catalog: advertised reasoning alone does not establish exact effort or disable support.
  return Array.isArray(m.supported_parameters)&&m.supported_parameters.includes('reasoning')?['auto','on']:['auto'];
}
function orThinking(modes: string[],effort: unknown) {
  const mode=typeof effort==='string'?effort:'auto';
  if(mode==='auto'||!modes.includes(mode))return null;
  if(mode==='on')return {enabled:true};
  if(mode==='off')return {effort:'none'};
  return {effort:mode};
}
// Opt in only models whose native transport has been validated for this deployment.
function googleNativeModels(){return (env('AXION_AGENT_NATIVE_MODELS')||'').split(',').map(x=>x.trim()).filter(x=>x.startsWith('gemini-')&&Object.hasOwn(models,x));}
type OrModel = {id:string; name:string; max_tokens:number; context:number; native_tools:boolean; reasoning:boolean; thinking_modes:string[]};
let orCache: {until:number; models:OrModel[]} | null = null;
function zeroPrice(x: unknown) {
  return (typeof x==='string' && x.trim()!=='' || typeof x==='number') && Number(x)===0;
}
// Axion already offers these models directly via Google AI Studio.
function excludedOpenRouterModel(id: unknown) {
  return typeof id==='string' && /^(?:or:)?google\/gemma-4-(?:26b(?:-a4b)?|31b)(?:-it)?(?::free)?$/i.test(id);
}
async function freeCatalog(): Promise<OrModel[]> {
  if (orCache && orCache.until>Date.now()) return orCache.models;
  const response = await fetch('https://openrouter.ai/api/v1/models',{signal:AbortSignal.timeout(6000),redirect:'error'});
  if (!response.ok) throw Error('openrouter_catalog');
  const body = await response.json();
  if (!Array.isArray(body.data)) throw Error('openrouter_catalog');
  const result: OrModel[] = [];
  for (const m of body.data) {
    if (typeof m.id !== 'string' || excludedOpenRouterModel(m.id) || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+:free$/.test(m.id) ||
        !zeroPrice(m.pricing?.prompt) || !zeroPrice(m.pricing?.completion) ||
        !Object.values(m.pricing).every(zeroPrice) ||
        !m.architecture?.input_modalities?.includes('text') || !m.architecture?.output_modalities?.includes('text')) continue;
    const context = Math.floor(Number(m.context_length));
    if (!Number.isFinite(context) || context<1024) continue;
    const completion = Math.floor(Number(m.top_provider?.max_completion_tokens));
    const max = Math.min(16384, context, completion>0 ? completion : 4096);
    result.push({id:'or:'+m.id,name:String(m.name || m.id).slice(0,120),max_tokens:max,context,
      native_tools:Array.isArray(m.supported_parameters)&&['tools','tool_choice'].every(k=>m.supported_parameters.includes(k)),reasoning:orReasoningModes(m).length>1,thinking_modes:orReasoningModes(m)});
  }
  orCache={until:Date.now()+60000,models:result};
  return result;
}

Deno.serve(async (req) => {
  const requestStarted=Date.now();
  if (req.headers.get('Origin') !== origin) return json({ error: 'origin' }, 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'method' }, 405);
  const base = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const admin = env('SUPABASE_SERVICE_ROLE_KEY');
  const key = env('GEMINI_API_KEY');
  const zaiKey = env('ZAI_API_KEY');
  const zaiEnabled = !!zaiKey && env('AXION_ZAI_ENABLED') === 'true';
  // Closed by default. Explicit authenticated mode is for controlled testing or eligible deployments.
  const accessMode = env('AXION_GEMINI_ACCESS_MODE') || 'allowlist';
  const allowed = env('AXION_GEMINI_ALLOWED_EMAILS').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const allConfirmed = accessMode === 'authenticated';
  const managementRoute = new URL(req.url).searchParams.get('community');
  const management = managementRoute === '1' || managementRoute === 'google';
  if (!base || !anon || !admin || (!management && !key) ||
      (!allConfirmed && (accessMode !== 'allowlist' || !allowed.length)) ||
      (!management && env('AXION_GEMINI_ENABLED') !== 'true'))
    return json({ error: 'cloud_disabled' }, 503);
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer [^\s]+$/.test(auth)) return json({ error: 'auth' }, 401);
  try {
    const who = await fetch(base + '/auth/v1/user', {
      headers: { apikey: anon, Authorization: auth },
      signal: AbortSignal.timeout(8000),
    });
    if (!who.ok) return json({ error: 'auth' }, 401);
    const user = await who.json();
    if (!user.id || !user.email_confirmed_at || !user.email ||
        (!allConfirmed && !allowed.includes(String(user.email).toLowerCase())))
      return json({ error: 'not_allowed' }, 403);
    if (management) {
      const provider=managementRoute==='google'?'google':(new URL(req.url).searchParams.get('provider') || 'openrouter');
      if(provider!=='openrouter' && provider!=='google')return json({error:'invalid_provider'},400);
      return await manageKey(req,base,admin,user.id,provider);
    }
    if (req.method === 'GET') {
      let sources: KeySource[] = [], catalog: OrModel[] = [];
      if (orEnabled()) try {
        sources = await sourceOptions(base,admin,user.id);
        if (sources.length) catalog = await freeCatalog();
      } catch { sources=[]; }
      let googleSources: KeySource[]=['server'];
      let googleManaged=false;
      if(googleEnabled())try {
        googleSources=await sourceOptions(base,admin,user.id,'google');googleManaged=true;
      } catch {googleSources=['server'];}
      let advancedReady=false;
      try {advancedReady=(!googleEnabled() || googleManaged) && await advancedAllowed(base,admin,user.id,googleSources[0]||null);} catch {}
      return json({available:true,google_advanced:advancedReady,google_source:googleSources[0]||null,google_sources:googleSources,google_managed:googleManaged,model:'gemini-3.5-flash-lite',models:[...Object.keys(models).filter(m=>(!m.startsWith('glm-')||zaiEnabled) && (!advancedGoogleModels.has(m)||advancedReady)),...catalog.map(m=>m.id)],openrouter_models:catalog,openrouter_source:sources[0] || null,openrouter_sources:sources,router_version:14,output_caps:Object.fromEntries(Object.keys(models).map(id=>[id,chatCap(id)])),request_deadline_ms:135000,agent_native:[...googleNativeModels(),...catalog.filter(m=>m.native_tools).map(m=>m.id)],google_thinking_levels:GOOGLE_LEVELS});
    }
    let payload;
    try { payload = await boundedBody(req); } catch { return json({ error: 'invalid_body' }, 400); }
    const input = payload?.messages;
    if (!Array.isArray(input) || !input.length || input.length > 79)
      return json({ error: 'messages' }, 400);
    let chars = 0;
    for (const m of input) {
      if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' ||
          !m.content.trim() || (m.attachment_ids && (!Array.isArray(m.attachment_ids) || m.attachment_ids.length)))
        return json({ error: 'text_only' }, 400);
      chars += m.content.length;
    }
    if (chars > 80000 || input[0].role !== 'user' || input.at(-1).role !== 'user' ||
        input.some((m, i) => i > 0 && m.role === input[i - 1].role))
      return json({ error: 'context_limit' }, 400);
    // Conservative UTF-8 byte budget plus per-turn/system overhead. Not an exact tokenizer.
    const estimate = input.reduce((n, m) => n + new TextEncoder().encode(m.content).length + 64, 512);
    const isOr = typeof payload.cloud_model==='string' && payload.cloud_model.startsWith('or:');
    let orModel: OrModel | undefined, orKey = '', orSource: KeySource | null = null;
    if (isOr) {
      if (!orEnabled() || payload.openrouter_consent!==true) return json({error:'openrouter_disabled_or_consent'},403);
      if (excludedOpenRouterModel(payload.cloud_model)) return json({error:'invalid_model'},400);
      orModel=(await freeCatalog()).find(m=>m.id===payload.cloud_model);
      if (!orModel) return json({error:'invalid_model'},400);
      if (estimate+128>orModel.context) return json({error:'model_context_limit'},400);
      const source=await availableSource(base,admin,user.id);
      if (!source || source!==payload.openrouter_source) return json({error:'key_source_changed'},409);
      orSource=source;
      orKey=await takeKey(base,admin,user.id,source);
      if (!orKey) return json({error:'key_source_changed'},409);
    }
    const model = isOr ? orModel!.id : chooseModel(payload.cloud_model, estimate);
    if (!model) return json({ error: 'invalid_model' }, 400);
    const isZai = model.startsWith('glm-');
    if (isZai && !zaiEnabled) return json({ error: 'invalid_model' }, 400);
    if (model.startsWith('gemma-') && estimate > 14400)
      return json({ error: 'model_context_limit' }, 400);
    const isGoogle=!isOr && !isZai;
    let googleSource: KeySource | null = isGoogle?'server':null, googleKey=key;
    if(isGoogle && payload.google_source!==undefined) {
      if(payload.google_consent!==true)return json({error:'google_consent_required'},403);
      const source=await availableSource(base,admin,user.id,'google');
      if(!source || source!==payload.google_source)return json({error:'key_source_changed'},409);
      googleSource=source;
    }
    const isAdvanced=isGoogle && advancedGoogleModels.has(model);
    if(isAdvanced && (payload.google_advanced_consent!==true || payload.google_source===undefined ||
      !await advancedAllowed(base,admin,user.id,googleSource)))return json({error:'google_advanced_not_allowed'},403);
    // Preserve all existing Google and Z.ai quota checks, even for personal/community Google keys.
    // Legacy clients without explicit Google consent always use only the original server key.
    if (!isOr) {
    const requestId = crypto.randomUUID();
    const reserve = await fetch(base + '/rest/v1/rpc/' + (isZai ? 'axion_zai_reserve' : 'axion_cloud_reserve'), {
      method: 'POST',
      headers: { apikey: admin, Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
      body: JSON.stringify(isZai ? { p_user: user.id, p_request: requestId, p_input: estimate } : { p_user: user.id, p_model: quotaModel(model), p_input: estimate }),
      signal: AbortSignal.timeout(8000),
    });
    if (!reserve.ok) return json({ error: 'quota_unavailable' }, 503);
    const decision = await reserve.json();
    if (decision !== 'ok') {
      if (decision === 'context_limit') return json({ error: 'model_context_limit' }, 400);
      if (['user_quota', 'global_quota', 'model_quota', 'concurrency_limit'].includes(decision)) return json({ error: decision }, 429);
      return json({ error: 'quota_unavailable' }, 503);
    }
    }
    if(isGoogle && googleSource && googleSource!=='server') {
      googleKey=await takeKey(base,admin,user.id,googleSource,'google',isAdvanced);
      if(!googleKey)return json({error:'key_source_changed'},409);
    }
    const native=payload.agent_protocol==='native-step-v1' && (isOr?orModel?.native_tools:isGoogle&&googleNativeModels().includes(model));
    const requestedThinking=payload.reasoning_effort;
    const googleConfig=isGoogle?googleThinking(model,requestedThinking):null;
    const orConfig=isOr?orThinking(orModel!.thinking_modes,requestedThinking):null;
    const glmOn=payload.cloud_model==='glm-4.7-flash-thinking'||['on','light','low','medium','high','xhigh'].includes(requestedThinking);
    const thinkingMode=isGoogle?(googleConfig?.thinkingLevel.toLowerCase()||'auto'):isOr?(orConfig?.effort==='none'?'off':orConfig?.effort||('enabled' in (orConfig||{})?'on':'auto')):isZai?(glmOn?'on':'off'):'auto';
    const cap = isOr ? Math.min(orModel!.max_tokens,orModel!.context-estimate-64) : chatCap(model);
    const requestedMax=Number(payload.max_new_tokens);
    const max=Math.min(cap,Math.max(64,Number.isFinite(requestedMax)&&requestedMax>0?Math.floor(requestedMax):cap));
    const contents = input.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const start = Date.now();
    const abort = new AbortController();
    const provider=isOr?'openrouter':isZai?'zai':'google';
    const traceId=crypto.randomUUID();
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;abort.abort();},Math.max(1,135000-(Date.now()-requestStarted)));
    const report=(info: Record<string,unknown>)=>{
      // No prompt, user identifier, provider body, bearer token or key in diagnostics.
      console.warn(JSON.stringify({event:'axion_generation_failure',trace_id:traceId,provider,model,elapsed_ms:Date.now()-requestStarted,error:info.error,upstream_status:info.upstream_status,provider_code:info.provider_code,finish_reason:info.finish_reason}));
      return {...info,provider,model,trace_id:traceId};
    };
    const upstreamFailure=(status:number,error:any,headers:Headers|null)=>{
      const normalized=upstreamStatus(status);
      const info=isOr?orFailure(normalized,error,headers,orSource):isGoogle?googleFailure(normalized,error,headers,googleSource):{
        error:'zai_error',upstream_status:normalized,kind:normalized===429?'rate_unknown':normalized===401||normalized===403?'access':normalized===402?'budget':'unavailable',retry_at:retryInfo(headers),key_source:'server'
      };
      return {...info,provider_code:providerCode(error?.code)};
    };
    req.signal.addEventListener('abort', () => abort.abort(), { once: true });
    let upstream: Response;
    try {
      if (isOr) {
        upstream = await fetch('https://openrouter.ai/api/v1/chat/completions',{
          method:'POST',headers:{Authorization:'Bearer '+orKey,'Content-Type':'application/json','HTTP-Referer':origin,'X-Title':'Axion AI'},
          body:JSON.stringify({model:orModel!.id.slice(3),stream:true,...(native?nativeBody(true):{}),max_tokens:Math.floor(max),
            provider:{max_price:{prompt:0,completion:0,request:0},data_collection:'deny',zdr:true,allow_fallbacks:false},
            ...(orConfig ? {reasoning:orConfig} : {}),
            messages:[{role:'system',content:'You are an AI assistant in Axion. Answer in the user language. Do not claim access to local files, tools or live web search.'},...input.map(m=>({role:m.role,content:m.content}))]}),
          signal:abort.signal,redirect:'error',
        });
      } else if (isZai) {
        upstream = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
          method: 'POST', headers: { Authorization: 'Bearer ' + zaiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'glm-4.7-flash', stream: true, max_tokens: Math.floor(max),
            thinking: { type: glmOn ? 'enabled' : 'disabled' },
            messages: [{ role: 'system', content: 'You are GLM-4.7-Flash in Axion. Answer in the user language. Do not claim access to local files, tools or live web search.' }, ...input.map(m => ({ role: m.role, content: m.content }))],
          }), signal: abort.signal, redirect: 'error',
        });
      } else upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse', {
        method: 'POST',
        headers: { 'x-goog-api-key': googleKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are ' + models[model as Model] + ', a cloud model in Axion. Answer in the user language. Be clear about limitations; do not claim access to local files, tools or live web search.' }] },
          ...(native?nativeBody(false):{}), contents, generationConfig: { maxOutputTokens: Math.floor(max), candidateCount: 1, ...(googleConfig?{thinkingConfig:googleConfig}:{}) }
        }),
        signal: abort.signal,
      });
    } catch {
      clearTimeout(timer);
      return json(report({error:timedOut?'upstream_timeout':'upstream_unavailable'}),timedOut?504:502);
    }
    if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      try {
        const error=await boundedError(upstream);
        if(timedOut)return json(report({error:'upstream_timeout'}),504);
        if(upstream.ok&&!error)return json(report({error:'upstream_protocol',upstream_status:upstream.status}),502);
        const info=upstreamFailure(upstream.ok?upstreamStatus(error?.code):upstream.status,error,upstream.headers);
        return json(report(info),responseStatus(info.upstream_status));
      } finally {clearTimeout(timer);}
    }
    const reader = upstream.body.getReader(), enc = new TextEncoder(), dec = new TextDecoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let content = '', reason = '', remainder = '', finish = '', tokens: number | undefined, inputTokens: number | undefined, thoughtTokens: number | undefined;
        let streamFailure: Record<string,unknown> | null = null;
        let callName='', callArgs='', nativeDecisions=0;
        const emit = (event: unknown) => controller.enqueue(enc.encode(JSON.stringify(event) + '\n'));
        function parse(block: string) {
          const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
          if (!data || data === '[DONE]') return;
          const e = JSON.parse(data);
          if (e.error || (!e.choices&&!e.candidates&&isZai&&e.code)) {
            const error=e.error||e;
            streamFailure=upstreamFailure(upstreamStatus(error.code),error,upstream.headers);
            throw Error('upstream');
          }
          if(isGoogle&&e.promptFeedback?.blockReason) {
            streamFailure={error:'content_filtered'};
            throw Error('filtered');
          }
          if (isZai || isOr) {
            const c = e.choices?.[0], d = c?.delta;
            if(native && Array.isArray(d?.tool_calls)) for(const call of d.tool_calls){
              if(call.index!==0)throw Error('multiple_agent_calls');
              callName+=call.function?.name||'';callArgs+=call.function?.arguments||'';
              if(callName.length>80||callArgs.length>80000)throw Error('agent_call_size');
            }
            const thought = d?.reasoning_content ?? d?.reasoning;
            if (typeof thought === 'string' && thought) {
              reason += thought;
              if (reason.length > 8000000) throw Error('size');
              emit({ type: 'delta', reason: thought });
            }
            if (typeof d?.content === 'string' && d.content) {
              content += d.content;
              if (content.length > 8000000) throw Error('size');
              emit({ type: 'delta', content: d.content });
            }
            if (c?.finish_reason) finish = finishCode(c.finish_reason);
            if (Number.isFinite(e.usage?.completion_tokens)) tokens = e.usage.completion_tokens;
            if (Number.isFinite(e.usage?.prompt_tokens)) inputTokens=e.usage.prompt_tokens;
            if (Number.isFinite(e.usage?.completion_tokens_details?.reasoning_tokens)) thoughtTokens=e.usage.completion_tokens_details.reasoning_tokens;
            return;
          }
          const c = e.candidates?.[0];
          for (const part of c?.content?.parts || []) {
            if(native&&part.functionCall){
              if(++nativeDecisions>1)throw Error('multiple_agent_calls');
              content=encodeDecision(part.functionCall.name,part.functionCall.args);continue;
            }
            if (typeof part.text !== 'string') continue;
            if(part.thought===true) {
              reason+=part.text;
              if(reason.length>8000000)throw Error('size');
              emit({type:'delta',reason:part.text});continue;
            }
            content += part.text;
            if (content.length > 1000000) throw Error('size');
            emit({ type: 'delta', content: part.text });
          }
          if (c?.finishReason) finish = finishCode(c.finishReason);
          if (Number.isFinite(e.usageMetadata?.candidatesTokenCount)) tokens = e.usageMetadata.candidatesTokenCount;
          if (Number.isFinite(e.usageMetadata?.promptTokenCount)) inputTokens=e.usageMetadata.promptTokenCount;
          if (Number.isFinite(e.usageMetadata?.thoughtsTokenCount)) thoughtTokens=e.usageMetadata.thoughtsTokenCount;
        }
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        try {
          emit({ type: 'start', model, trace_id:traceId, max_tokens:max, thinking_mode:thinkingMode, ...(isOr ? {key_source:orSource} : isGoogle ? {key_source:googleSource} : {}) });
          heartbeat=setInterval(()=>{try{emit({type:'heartbeat'});}catch{abort.abort();}},12000);
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            remainder += dec.decode(value, { stream: true });
            const blocks = remainder.split(/\r?\n\r?\n/);
            remainder = blocks.pop() || '';
            for (const block of blocks) parse(block);
            if (remainder.length > 2000000) throw Error('event_size');
          }
          parse(remainder + dec.decode());
          if(!finish)throw Error('empty_or_interrupted');
          if(timedOut)throw Error('timeout');
          const completed=finish===(isZai||isOr?'stop':'STOP')||(native&&isOr&&finish==='tool_calls');
          if(native&&!completed){streamFailure={error:finishFailure(finish),finish_reason:finish};throw Error('incomplete_agent');}
          if(native&&isOr)content=encodeDecision(callName,JSON.parse(callArgs));
          if(native&&!isOr&&nativeDecisions!==1)throw Error('missing_agent_call');
          if(!content){streamFailure={error:finishFailure(finish),finish_reason:finish};throw Error('empty_answer');}
          const terminal={type:'done',content,reason,tokens,input_tokens:inputTokens,reasoning_tokens:thoughtTokens,thinking_mode:thinkingMode,total_s:(Date.now()-start)/1000,hit_limit:!completed,finish_reason:finish,trace_id:traceId,artifacts:[],model,...(isOr?{key_source:orSource}:isGoogle?{key_source:googleSource}:{})};
          if(!completed)report({error:finishFailure(finish),finish_reason:finish});
          emit(terminal);
          controller.close();
        } catch (err) {
          const tag=err instanceof Error?err.message:'';
          const error=timedOut?'stream_timeout':tag==='size'||tag==='event_size'?'stream_size':tag==='empty_or_interrupted'?'stream_interrupted':err instanceof SyntaxError?'stream_protocol':native?'agent_incomplete':'stream_interrupted';
          try {emit({type:'error',...report(streamFailure||{error,finish_reason:finish||undefined})});controller.close();}catch{/* disconnected */}
        }
        finally {if(heartbeat!==undefined)clearInterval(heartbeat);clearTimeout(timer);await reader.cancel().catch(()=>{});}
      },
      async cancel() { clearTimeout(timer); abort.abort(); await reader.cancel().catch(() => {}); }
    });
    return new Response(stream, { headers: { ...cors, 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  } catch { return json({ error: 'cloud_unavailable' }, 503); }
});
