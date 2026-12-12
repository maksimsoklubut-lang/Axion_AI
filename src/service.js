import {guestDiagnostic as explainGuestFailure} from './guest-reminder.js?v=1';
import {cloudIds,excludedOpenRouterModel,GUEST_GEMMA_IDS,isGuestGemma} from './workspace/registry.js?v=router-clean-1';
import { lease, sameTarget } from './data.js';
import {parseOpenRouterFailure,activeBackoff,appliesToFailure,failureText,keySourceName,routeKeySource} from './openrouter-status.js?v=5';
const CLOUD_PATH = '/functions/v1/smart-worker';
const GUEST_PATH='/functions/v1/guest-gemma';
const labels = {
  connecting: 'Подключение',
  offline: 'Сервер выключен',
  online: 'Сервер онлайн',
  busy: 'Сервер занят',
  starting: 'Сервер запускается',
  interrupted: 'Связь прервана',
  reconnecting: 'Переподключение',
};
export class Backend {
  constructor(db, config, account, changed) {
    Object.assign(this, { db, config, account, changed });
    this.state = 'connecting';
    this.target = null;
    this.attempts = 0;
    this.sequence = 0;
    this.onOnline = () => this.poll();
    this.onVisibility = () => {
      if (!document.hidden) this.poll();
    };
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisibility);
  }
  get label() {
    return labels[this.state];
  }
  live() {
    return lease(this.target, this.config);
  }
  cloudLive() {
    const context = this.account();
    return context.owner && this.cloud?.owner === context.owner &&
      this.cloud.epoch === context.epoch && this.cloud.expires > Date.now()
      ? this.cloud.target : null;
  }
  guestLive(){
    const c=this.account();return !c.owner&&this.guestCloud?.epoch===c.epoch&&this.guestCloud.expires>Date.now()?this.guestCloud.target:null;
  }
  chatTarget() {
    if(!this.account().owner)return this.guestLive();
    const local = this.live();
    return local ? (this.state === 'online' ? local : null) : this.cloudLive();
  }
  agentTarget(model) {
    if (!this.account().owner) return null;
    if (model === 'auto') return this.chatTarget();
    if (model === 'local') return this.state === 'online' ? this.live() : null;
    const cloud = this.cloudLive();
    if (!cloud?.models.includes(model)) return null;
    if (!cloud.modelSelection) return this.live() ? null : cloud;
    return { ...cloud, agentModel: model, agentEpoch: this.account().epoch };
  }
  async refreshCloud(force = false, forAgent = false) {
    const context = this.account();
    if(!context.owner)return this.refreshGuest(force);
    // The task picker can request a cloud catalogue alongside a healthy local route.
    // Background heartbeats must neither start those probes nor invalidate an active handoff.
    if (this.live() && !forAgent) return;
    // Reuse a recently verified cloud route; avoid an Edge Function call every heartbeat.
    if (!force && this.cloudLive() && this.cloud.expires - Date.now() > 60000) return;
    if (!force && !forAgent && this.cloudProbe?.owner === context.owner &&
        this.cloudProbe.epoch === context.epoch && this.cloudProbe.until > Date.now()) return;
    const seq = (this.cloudSeq || 0) + 1;
    this.cloudSeq = seq;
    const valid = () => seq === this.cloudSeq && this.account().epoch === context.epoch &&
      this.account().owner === context.owner;
    this.cloudProbe = { owner: context.owner, epoch: context.epoch, until: Date.now() + 30000 };
    this.cloudStatus = { owner: context.owner, epoch: context.epoch, text: 'Проверка облачного API…' };
    let failure = 'Не удалось подключиться к Edge Function (сеть, CORS или тайм-аут).';
    try {
      const base = new URL(this.config.supabaseUrl);
      if (base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co') ||
        base.username || base.password || base.port || base.pathname !== '/') throw Error();
      const target = {
        provider: 'gemini', instance: 'axion-gemini-cloud', base: base.origin + CLOUD_PATH,
        max_tokens: 4096, vision: false
      };
      const { data, error } = await this.db.auth.getSession();
      if (error || !valid() || data.session?.user.id !== context.owner) {
        failure = 'Сессия Supabase недоступна. Войдите снова.';
        throw Error();
      }
      const r = await fetch(target.base, {
        headers: { Authorization: 'Bearer ' + data.session.access_token, apikey: this.config.publishableKey },
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(8000)
      });
      if (!r.ok) {
        const info = await r.json().catch(() => ({}));
        const knownErrors = {
          cloud_disabled: 'Проверьте AXION_GEMINI_ENABLED, GEMINI_API_KEY и список разрешённых email в Secrets.',
          not_allowed: 'Этот аккаунт не входит в список AXION_GEMINI_ALLOWED_EMAILS.',
          auth: 'Не удалось подтвердить сессию Supabase.',
          origin: 'Адрес сайта не разрешён в Edge Function.',
        };
        failure = 'Edge Function HTTP ' + r.status + ': ' +
          (Object.hasOwn(knownErrors, info?.error) ? knownErrors[info.error] :
            r.status === 401 ? 'Проверьте авторизацию и настройки JWT функции.' :
            r.status === 404 ? 'Функция smart-worker не найдена.' :
            r.status === 503 ? 'Функция недоступна. Проверьте deployment и логи.' :
            'Проверьте логи функции smart-worker.');
        throw Error();
      }
      const info = await r.json();
      if (!info.available) { failure = 'Edge Function вернула неожиданный ответ проверки.'; throw Error(); }
      const known = cloudIds;
      target.modelSelection = Array.isArray(info.models);
      target.models = Array.isArray(info.models) ? known.filter(id => info.models.includes(id)) : known.filter(id => id === info.model);
      target.openrouterModels = (Array.isArray(info.openrouter_models) ? info.openrouter_models : []).filter(m=>m && typeof m.id==='string' && !excludedOpenRouterModel(m.id) && /^or:[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+:free$/.test(m.id) && info.models?.includes(m.id) && typeof m.name==='string' && Number.isInteger(m.max_tokens) && m.max_tokens>0 && m.max_tokens<=131072);
      target.agentNative=Array.isArray(info.agent_native)?info.agent_native.filter(id=>info.models?.includes(id)):[];
      target.routerVersion=Number(info.router_version)||0;
      target.googleThinkingLevels=Object.fromEntries(Object.entries(info.google_thinking_levels||{}).filter(([id,levels])=>known.includes(id)&&Array.isArray(levels)).map(([id,levels])=>[id,levels.filter(x=>['minimal','low','medium','high','xhigh'].includes(x))]));
      target.googleSource=keySourceName(info.google_source)?info.google_source:null;
      target.googleSources=Array.isArray(info.google_sources)?info.google_sources.filter(keySourceName):[];
      target.googleManaged=info.google_managed===true;
      target.openrouterSource = ['personal','community','server'].includes(info.openrouter_source) ? info.openrouter_source : null;
      target.openrouterSources = Array.isArray(info.openrouter_sources) ? [...new Set(info.openrouter_sources.filter(keySourceName))] : target.openrouterSource ? [target.openrouterSource] : [];
      if (target.openrouterSource) target.models.push(...target.openrouterModels.map(m=>m.id));
      target.legacyGlmThinking = Array.isArray(info.models) && info.models.includes('glm-4.7-flash-thinking') && !(info.router_version >= 6);
      if (target.modelSelection && !target.models.length) {failure='Облачный сервер не объявил поддерживаемые модели.';throw Error();}
      if (valid() && (forAgent || !this.live())) {
        this.cloud = { owner: context.owner, epoch: context.epoch, target, expires: Date.now() + 180000 };
        this.cloudStatus = { owner: context.owner, epoch: context.epoch, text: 'Облачный API доступен.' };
        this.changed(false);
      }
    } catch {
      if (valid()) {
        this.cloud = null;
        this.cloudStatus = { owner: context.owner, epoch: context.epoch, text: failure };
        this.changed(false);
      }
    }
  }
  guestDiagnostic(){
    const c=this.account();return !c.owner&&this.guestStatus?.epoch===c.epoch?this.guestStatus.text:'';
  }
  async refreshGuest(force=false){
    const c=this.account();
    if(c.owner)return;
    if(this.guestPending?.epoch===c.epoch)return this.guestPending.promise;
    const pending={epoch:c.epoch,promise:this.probeGuest(force,c)};
    this.guestPending=pending;
    try{await pending.promise;}finally{if(this.guestPending===pending)this.guestPending=null;}
  }
  async probeGuest(force,c){
    if(!force&&this.guestProbe?.epoch===c.epoch&&this.guestProbe.until>Date.now())return;
    if(!force&&this.guestLive()&&this.guestCloud.expires-Date.now()>60000)return;
    const seq=(this.guestSeq||0)+1;this.guestSeq=seq;
    const valid=()=>seq===this.guestSeq&&!this.account().owner&&this.account().epoch===c.epoch;
    this.guestProbe={epoch:c.epoch,until:Date.now()+30000};
    let failure=explainGuestFailure(0);
    try{
      const base=new URL(this.config.supabaseUrl);
      if(base.protocol!=='https:'||!base.hostname.endsWith('.supabase.co')||base.username||base.password||base.port||base.pathname!=='/')throw Error();
      const url=base.origin+GUEST_PATH;
      const response=await fetch(url,{headers:{apikey:this.config.publishableKey},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
      const info=await response.json().catch(()=>({}));
      const models=GUEST_GEMMA_IDS.filter(id=>Array.isArray(info.models)&&info.models.includes(id));
      if(!response.ok){failure=explainGuestFailure(response.status,info.error);throw Error();}
      if(info.guest!==true||info.available!==true||!models.length){failure='Гостевой сервер не объявил доступные Gemma. Проверьте версию guest-gemma.';throw Error();}
      if(valid()){
        this.guestStatus={epoch:c.epoch,text:''};
        this.guestCloud={epoch:c.epoch,expires:Date.now()+120000,target:{guest:true,provider:'gemini',instance:'axion-guest-gemma',base:url,models,modelSelection:true,max_tokens:2048,vision:false,googleThinkingLevels:Object.fromEntries(models.map(id=>[id,['minimal','high']]))}};
        this.changed(false);
      }
    }catch{if(valid()){this.guestCloud=null;this.guestStatus={epoch:c.epoch,text:failure};this.changed(false);}}
  }
  async guestApi(path,options,target){
    const c=this.account(),base=new URL(this.config.supabaseUrl);
    const valid=()=>!this.account().owner&&this.account().epoch===c.epoch;
    if(c.owner||path!=='/api/chat'||options.method!=='POST'||!valid()||!sameTarget(this.guestLive(),target)||target.base!==base.origin+GUEST_PATH)throw Error('Гостевой режим недоступен.');
    const payload=JSON.parse(options.body||'{}');
    if(!isGuestGemma(payload.cloud_model)||!target.models.includes(payload.cloud_model)||payload.guest_consent!==true)throw Error('Для этой модели войдите в аккаунт.');
    options.signal?.throwIfAborted();
    const response=await fetch(target.base,{...options,headers:{apikey:this.config.publishableKey,'Content-Type':'application/json'},body:JSON.stringify({cloud_model:payload.cloud_model,messages:payload.messages,guest_consent:true,reasoning_effort:payload.reasoning_effort,max_new_tokens:payload.max_new_tokens}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
    if(!valid()){await response.body?.cancel();throw Error('Режим доступа изменился.');}
    if(!response.ok){
      const e=await response.json().catch(()=>({}));
      throw Error(response.status===429?'Общий гостевой лимит исчерпан. Попробуйте позже или войдите в аккаунт.':e.error==='context_limit'?'Слишком длинная история. Начните новый чат.':e.error==='quota_unavailable'?'Гостевая квота не настроена. Проверьте SQL-функцию axion_guest_gemma_reserve.':e.error==='guest_upstream'?'Google не принял запрос Gemma. Проверьте ключ, доступность модели и квоту.':explainGuestFailure(response.status,e.error));
    }
    return response;
  }
  async community(action, values = {}, signal, provider='openrouter') {
    if(!['openrouter','google'].includes(provider))throw Error('Неизвестный провайдер.');
    const context = this.account();
    if(provider==='google' && action && !(this.googleManagement?.owner===context.owner && this.googleManagement?.epoch===context.epoch))throw Error('Обновите серверную функцию до router v9.');
    const valid = () => context.owner && this.account().owner === context.owner && this.account().epoch === context.epoch;
    const base = new URL(this.config.supabaseUrl);
    if (!valid() || base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co') || base.username || base.password || base.port || base.pathname !== '/') throw Error('Требуется вход.');
    const {data,error} = await this.db.auth.getSession();
    if (error || !valid() || data.session?.user.id !== context.owner) throw Error('Войдите снова.');
    signal?.throwIfAborted();
    const response = await fetch(base.origin+CLOUD_PATH+(provider==='google'?'?community=google':'?community=1'),{
      method:action?'POST':'GET',headers:{Authorization:'Bearer '+data.session.access_token,apikey:this.config.publishableKey,'Content-Type':'application/json'},
      ...(action?{body:JSON.stringify({action,...values})}:{}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),
      credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'
    });
    if (!valid()) {await response.body?.cancel();throw Error('Аккаунт изменился.');}
    const result=await response.json().catch(()=>({}));
    if(provider==='google' && response.ok && !Object.hasOwn(result,'google_sources'))return {key:null,enabled:false,google_sources:[],google_source:null,community_enabled:false};
    if (!response.ok || !Object.hasOwn(result,'key')) throw Error(result.error==='invalid_key' || result.error==='key_validation_failed'?'Ключ не подтверждён '+(provider==='google'?'Google.':'OpenRouter.'):'Community Keys недоступен (HTTP '+response.status+').');
    if (!valid()) throw Error('Аккаунт изменился.');
    if(provider==='google' && result.enabled && Object.hasOwn(result,'google_sources'))this.googleManagement={owner:context.owner,epoch:context.epoch};
    if (action) {this.orFailures=[];this.cloud=null;void this.refreshCloud(true);}
    return result;
  }
  openrouterFailure(model, target=this.cloudLive()) {
    const context=this.account();
    const matching=(this.orFailures || []).filter(f=>f.owner===context.owner && f.epoch===context.epoch && appliesToFailure(f,model,routeKeySource(model,target)));
    return matching.find(f=>activeBackoff(f,model,routeKeySource(model,target))) || matching[0] || null;
  }
  openrouterBackoff(model,target=this.cloudLive()) {
    const f=this.openrouterFailure(model,target);
    return activeBackoff(f,model,routeKeySource(model,target)) ? f : null;
  }
  recordOpenrouterFailure(status,data,model,target) {
    const context=this.account();
    const f=parseOpenRouterFailure(status,data,model,routeKeySource(model,target));
    if(!f || !context.owner)return null;
    const old=(this.orFailures||[]).filter(x=>x.owner===context.owner && x.epoch===context.epoch && !(x.source===f.source && x.model===f.model));
    this.orFailures=[{...f,owner:context.owner,epoch:context.epoch},...old].slice(0,40);
    return f;
  }
  clearOpenrouterFailure(model,target) {
    const context=this.account();
    this.orFailures=(this.orFailures||[]).filter(f=>!(f.owner===context.owner && f.epoch===context.epoch && appliesToFailure(f,model,routeKeySource(model,target))));
  }
  async cloudApi(path, options, target, onDispatch) {
    const context = this.account();
    const valid = () => context.owner && this.account().epoch === context.epoch &&
      this.account().owner === context.owner;
    const base = new URL(this.config.supabaseUrl);
    const payload = JSON.parse(options.body || '{}');
    const requestedModel = payload.cloud_model || '';
    const available = () => {
      const current = this.cloudLive();
      if (!sameTarget(current, target)) return false;
      if (!target.agentModel) return !this.live();
      return context.epoch === target.agentEpoch && requestedModel === target.agentModel && current.modelSelection &&
        current.models.includes(requestedModel) &&
        routeKeySource(requestedModel, current) === routeKeySource(requestedModel, target);
    };
    if (target.agentModel && valid() && context.epoch === target.agentEpoch && this.live()) {
      options.signal?.throwIfAborted();
      await this.refreshCloud(false, true);
    }
    if (path !== '/api/chat' || options.method !== 'POST' || !valid() || !available() ||
      target.base !== base.origin + CLOUD_PATH ||
      base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co'))
      throw Error('Облачный маршрут недоступен.');
    const { data, error } = await this.db.auth.getSession();
    if (error || !valid() || data.session?.user.id !== context.owner) throw Error('Войдите снова.');
    if (!available()) throw Error('Облачный маршрут изменился. Выберите доступную модель.');
    options.signal?.throwIfAborted();
    const backoff=this.openrouterBackoff?.(requestedModel,target);
    if(backoff)throw Error(failureText(backoff));
    onDispatch?.();
    const response = await fetch(target.base, {
      ...options, headers: {
        Authorization: 'Bearer ' + data.session.access_token,
        apikey: this.config.publishableKey, 'Content-Type': 'application/json'
      }, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
    });
    if (!valid()) { await response.body?.cancel(); throw Error('Аккаунт изменился.'); }
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      const f=this.recordOpenrouterFailure?.(response.status,result,requestedModel,target);
      if(f)throw Error(failureText(f));
      if(result.error==='key_source_changed')void this.refreshCloud(true, Boolean(target.agentModel));
      throw Error(result.error === 'google_advanced_not_allowed' ? 'Новые Gemini не разрешены для текущего ключа. Проверьте Community Keys и настройки сервера.' : result.error === 'key_source_changed' ? 'Доступ к ключу изменился. Обновите подключение и повторите.' : response.status === 402 ? 'Квота или бюджет OpenRouter исчерпаны.' : result.error === 'user_quota' ? 'Достигнут персональный лимит аккаунта. Попробуйте позже.' :
        result.error === 'global_quota' ? 'Общий тестовый лимит Axion исчерпан. Попробуйте позже.' : result.error === 'model_quota' ? 'Лимит выбранной модели. Дождитесь восстановления квоты.' :
        result.error === 'model_context_limit' ? 'Контекст слишком длинный для выбранной модели. Сократите историю.' :
        response.status === 429 ? 'Лимит облачных запросов исчерпан. Попробуйте позже.' :
        result.error === 'context_limit' ? 'Контекст слишком длинный для облачного режима. Начните новый чат.' :
        result.error === 'quota_unavailable' ? 'Квота облачного сервера не настроена.' :
        'Облачная модель недоступна (HTTP ' + response.status + ').');
    }
    return response;
  }
  cloudDiagnostic() {
    const context = this.account();
    return context.owner && this.cloudStatus?.owner === context.owner && this.cloudStatus.epoch === context.epoch
      ? this.cloudStatus.text : '';
  }
  resetScope() {
    this.scope = null;
  }
  set(row, state) {
    const moved = !!this.target !== !!row || (!!row && !sameTarget(this.target, row));
    if (moved) this.resetScope();
    this.target = row;
    this.state = state;
    this.changed(moved);
  }
  async poll(forceCloud = false) {
    clearTimeout(this.timer);
    this.lookup?.abort();
    const lookup = new AbortController();
    this.lookup = lookup;
    const seq = ++this.sequence;
    const timeout = setTimeout(() => lookup.abort(), 10000);
    if (this.attempts) this.set(null, 'reconnecting');
    try {
      const { data, error } = await this.db
        .from('axion_pages_server')
        .select('endpoint,instance,heartbeat,vision,max_tokens')
        .eq('id', 1)
        .abortSignal(lookup.signal)
        .maybeSingle();
      if (seq !== this.sequence) return;
      if (error) throw Error();
      const next = lease(data, this.config);
      this.attempts = 0;
      this.set(next, next ? 'online' : 'offline');
      clearTimeout(this.expiry);
      if (next)
        this.expiry = setTimeout(
          () => {
            if (!this.live()) this.set(null, 'offline');
          },
          Math.max(1, Date.parse(next.heartbeat) + 45000 - Date.now()),
        );
    } catch {
      if (seq !== this.sequence) return;
      this.attempts++;
      this.set(null, 'interrupted');
    } finally {
      clearTimeout(timeout);
      if (seq === this.sequence) void this.refreshCloud(forceCloud);
      if (seq === this.sequence && this.attempts < 6) {
        this.timer = setTimeout(
          () => this.poll(),
          this.attempts
            ? Math.min(60000, 1500 * 2 ** (this.attempts - 1))
            : document.hidden
              ? 30000
              : 15000,
        );
      }
    }
  }
  async api(path, options = {}, target = this.target, onDispatch) {
    if(target?.guest)return this.guestApi(path,options,target);
    if (target?.provider === 'gemini') return this.cloudApi(path, options, target, onDispatch);
    const context = this.account();
    const valid = () =>
      context.owner && this.account().epoch === context.epoch && sameTarget(target, this.live());
    if (!valid()) throw Error('Сервер или аккаунт изменился. Повторите действие.');
    const { data, error } = await this.db.auth.getSession();
    if (error || !valid() || data.session?.user.id !== context.owner)
      throw Error('Для продолжения войдите снова.');
    const headers = {
      Authorization: 'Bearer ' + data.session.access_token,
      'ngrok-skip-browser-warning': '1',
    };
    if (options.body) headers['Content-Type'] = 'application/json';
    if (options.method === 'POST') {
      if (
        !this.scope ||
        this.scope.epoch !== context.epoch ||
        !sameTarget(this.scope.target, target)
      ) {
        const response = await this.api('/api/account', { signal: options.signal }, target);
        const { scope } = await response.json();
        if (!valid() || typeof scope !== 'string' || !scope)
          throw Error('Не удалось подтвердить сессию сервера.');
        this.scope = { value: scope, target, epoch: context.epoch };
      }
      headers['X-Axion-Session'] = this.scope.value;
    }
    if (!valid()) throw Error('Адрес сервера устарел.');
    options.signal?.throwIfAborted();
    let response;
    try {
      onDispatch?.();
      response = await fetch(target.base + path, {
        ...options,
        headers,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      if (!options.signal?.aborted && valid()) this.set(null, 'interrupted');
      throw e;
    }
    if (!valid()) {
      await response.body?.cancel();
      throw Error('Сервер или аккаунт изменился.');
    }
    if (!response.ok) {
      if (response.status === 429) this.set(target, 'busy');
      if (response.status === 503) {
        const body = await response.json().catch(() => ({}));
        if (body.status === 'starting' || body.code === 'server_starting')
          this.set(target, 'starting');
      }
      throw Error(
        response.status === 401
          ? 'Сессия истекла. Войдите снова.'
          : 'Сервер вернул HTTP ' + response.status + '.',
      );
    }
    return response;
  }
}
export async function readEvents(response, onEvent, signal) {
  if (!response.body) throw Error('Поток ответа недоступен.');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let remainder = '';
  const parse = (line) => line.trim() && onEvent(JSON.parse(line)) === true;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (remainder + decoder.decode(value, { stream: true })).split('\n');
      remainder = lines.pop();
      if (remainder.length > 8 * 1024 * 1024) throw Error('Событие превышает допустимый размер.');
      for (const line of lines) if (parse(line)) return;
    }
    parse(remainder + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
