import { createClient } from '../assets/vendor/auth.js';
const output = document.getElementById('result');
const retry = document.getElementById('retry');
const log = (line) => { output.textContent += line + '\n'; };
const expected = 'https://gzjvwnhbdzgyobcbcewz.supabase.co';
const safeCodes = new Set(['auth','not_allowed','cloud_disabled','origin','cloud_unavailable','method','NOT_FOUND','UNAUTHORIZED_NO_AUTH_HEADER','UNAUTHORIZED_INVALID_JWT','BOOT_ERROR','INTERNAL_SERVER_ERROR','WORKER_ERROR']);
async function timed(url, options = {}, ms = 22000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const started = performance.now();
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
    return { response, elapsed: Math.round(performance.now()-started) };
  } finally { clearTimeout(timer); }
}
async function inspectAsset(path) {
  const {response} = await timed(new URL(path, location.href));
  if (!response.ok) throw new Error('asset_http_' + response.status);
  return response.text();
}
async function run() {
  retry.disabled = true;
  output.textContent = '';
  log('Axion Cloud Diagnostics v1');
  log('Origin: ' + location.origin);
  try {
    try {
      const html = await inspectAsset('./index.html?diagnostic=' + Date.now());
      const app = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
      if (!app || !/^app\.js(?:\?[\w=.-]+)?$/.test(app)) log('Версия сайта: не определена');
      else {
        log('Frontend: ' + app);
        const source = await inspectAsset('./' + app);
        const service = source.match(/from ['"]\.\/src\/service\.js(\?[\w=.-]+)?['"]/)?.[1] || '';
        const serviceCode = await inspectAsset('./src/service.js' + service);
        log('Маршрут опубликованного сайта: ' + (serviceCode.includes('/functions/v1/smart-worker') ? 'smart-worker' : serviceCode.includes('/functions/v1/axion-gemini') ? 'axion-gemini (старый)' : 'не определён'));
      }
    } catch (e) { log('Проверка файлов сайта: ' + (e?.name || 'Error')); }
    const cfg = window.AXION_CONFIG;
    if (!cfg || cfg.supabaseUrl !== expected || !cfg.publishableKey) { log('Конфигурация Supabase: не совпадает с проектом'); return; }
    log('Конфигурация Supabase: OK');
    const db = createClient(cfg.supabaseUrl, cfg.publishableKey, {auth:{flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
    const {data,error} = await db.auth.getSession();
    const session = data?.session;
    if (error || !session?.access_token) { log('Сессия: отсутствует или истекла. Войдите в Axion в этом же браузере.'); return; }
    log('Сессия: найдена');
    const endpoint = expected + '/functions/v1/smart-worker';
    log('GET: ' + endpoint);
    const started = performance.now();
    try {
      const {response,elapsed} = await timed(endpoint,{headers:{Authorization:'Bearer '+session.access_token,apikey:cfg.publishableKey}});
      log('HTTP: '+response.status+' ('+elapsed+' мс)');
      const result = await response.json().catch(()=>null);
      if (result?.available === true && response.ok) {
        log('Облако: доступно');
        log('Router version: '+(Number.isInteger(result.router_version)?result.router_version:'legacy'));
        const allowed = ['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemma-4-26b-a4b-it','gemma-4-31b-it','glm-4.7-flash','glm-4.7-flash-thinking'];
        const models = Array.isArray(result.models) ? allowed.filter(id=>result.models.includes(id)) : allowed.filter(id=>id===result.model);
        log('Модели: '+(models.join(', ')||'не указаны'));
      } else {
        const code = result?.error || result?.code;
        log('Код: '+(safeCodes.has(code)?code:'неизвестный или не JSON'));
        log('Облако: недоступно');
      }
    } catch(e) {
      log('Ошибка GET: '+(e?.name || 'Error')+' ('+Math.round(performance.now()-started)+' мс)');
      log(e?.name==='AbortError'?'Тайм-аут 22 с.':'Браузер не получил доступный HTTP-ответ (сеть, CORS или перенаправление).');
    } finally { db.auth.stopAutoRefresh(); }
  } catch(e) { log('Диагностика: '+(e?.name||'Error')); }
  finally { retry.disabled=false; }
}
retry.onclick=run;
document.getElementById('copy').onclick=async()=>{try{await navigator.clipboard.writeText(output.textContent)}catch{const selection=window.getSelection();const range=document.createRange();range.selectNodeContents(output);selection.removeAllRanges();selection.addRange(range)}};
void run();
