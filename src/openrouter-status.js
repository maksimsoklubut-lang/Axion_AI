export const keySourceName = source => source==='personal'?'Personal':source==='community'?'Community':source==='server'?'Server':'';
export const keyProvider = model => typeof model==='string' ? model.startsWith('nv:')?'nvidia':model.startsWith('or:')?'openrouter':model==='auto'||/^(gemini|gemma)-/.test(model)?'google':null : null;
export const routeKeySource = (model,route) => keyProvider(model)==='nvidia'?route?.nvidiaSource:keyProvider(model)==='openrouter'?route?.openrouterSource:keyProvider(model)==='google'?route?.googleSource:null;
export function parseOpenRouterFailure(status,data={},model='',source='',now=Date.now()) {
  const provider=keyProvider(model);
  if(!provider || ![401,402,403,429,502,503].includes(status))return null;
  if(provider==='nvidia'?data.error!=='nvidia_error':provider==='google' ? data.error!=='google_error' : data.error && data.error!=='openrouter_error')return null;
  const code=[401,402,403,429,502,503].includes(data.upstream_status)?data.upstream_status:status;
  const kinds=['account_rate','provider_rate','rate_unknown','budget','access','unavailable'];
  const kind=kinds.includes(data.kind)?data.kind:code===429?'rate_unknown':code===402?'budget':code===401||code===403?'access':'unavailable';
  const confirmed=Number.isFinite(data.retry_at)&&data.retry_at>now&&data.retry_at<=now+7*86400000;
  // Only short local backoff when upstream omits a reset time. Do not invent a quota reset.
  const retryAt=confirmed?data.retry_at:code===429?now+30000:null;
  return {code,kind,model,provider,source:keySourceName(source)?source:'',retryAt,confirmed,seenAt:now};
}
export function appliesToFailure(failure,model,source,now=Date.now()) {
  return !!failure && failure.source===source && keyProvider(model)===(failure.provider||keyProvider(failure.model)) && !!keyProvider(model) &&
    (failure.kind==='account_rate' || failure.kind==='budget' || failure.kind==='access' || failure.model===model) &&
    now-failure.seenAt<7*86400000;
}
export function activeBackoff(failure,model,source,now=Date.now()) {
  return appliesToFailure(failure,model,source,now) && Number.isFinite(failure.retryAt) && failure.retryAt>now;
}
export function failureText(failure,now=Date.now()) {
  if(!failure)return '';
  const label=failure.provider==='nvidia'?'NVIDIA NIM':failure.provider==='google'?'Google AI Studio':'OpenRouter';
  const description=({account_rate:'Лимит аккаунта OpenRouter',provider_rate:'Перегрузка или лимит поставщика модели',rate_unknown:'OpenRouter вернул ограничение запросов (429)',budget:'Недоступен бюджет или лимит ключа OpenRouter',access:'OpenRouter отклонил доступ к ключу',unavailable:'OpenRouter временно недоступен'})[failure.kind] || 'OpenRouter недоступен';
  const when=Number.isFinite(failure.retryAt) && failure.retryAt>now
    ? (failure.confirmed?'Повтор не ранее ':'Локальная пауза до ')+new Date(failure.retryAt).toLocaleString('ru')
    : 'Время восстановления не подтверждено';
  return description.replaceAll('OpenRouter',label)+' · '+when+'. Выберите другую доступную модель, например '+(failure.provider==='google'?'GLM или OpenRouter.':'GLM или Gemini.');
}
