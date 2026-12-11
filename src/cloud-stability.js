// Safe user-facing diagnostics; never render raw provider error messages.
const knownStatuses=new Set([200,400,401,402,403,404,408,413,422,429,500,502,503,504,546]);
const labels={google:'Google AI Studio',openrouter:'OpenRouter',zai:'Z.ai'};
export function safeTrace(value){return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)?value:'';}
export function cloudFailureText(data={},httpStatus=0){
 const e=data?.error, upstream=knownStatuses.has(data?.upstream_status)?data.upstream_status:0;
 const provider=Object.hasOwn(labels,data?.provider)?data.provider:e==='google_error'?'google':e==='openrouter_error'?'openrouter':e==='zai_error'?'zai':'';
 const name=labels[provider]||'Облачный сервер';
 const trace=safeTrace(data?.trace_id);
 const suffix=trace?' · ID '+trace:'';
 const descriptions={
  upstream_timeout:'Модель не начала отвечать до тайм-аута Axion.',
  stream_timeout:'Достигнут лимит времени генерации Axion. Полученный текст сохранён.',
  stream_interrupted:'Поток оборвался до подтверждения завершения. Полученный текст сохранён.',
  stream_size:'Ответ превысил безопасный размер потока.',
  stream_protocol:'Получен некорректный формат потока.',
  upstream_protocol:'Провайдер вернул не поток SSE. Проверьте endpoint и доступность модели.',
  upstream_unavailable:'Не удалось соединиться с API модели.',
  output_limit:'Бюджет токенов исчерпан. Если ответа ещё нет, увеличьте бюджет или уменьшите Thinking.',
  content_filtered:'Провайдер остановил ответ по своим правилам безопасности.',
  empty_answer:'Модель завершила запрос без текстового ответа.',
  agent_incomplete:'Шаг агента не завершён или не содержит корректного результата.',
 };
 if(Object.hasOwn(descriptions,e))return (provider?name+' · ':'')+descriptions[e]+suffix;
 if(['google_error','openrouter_error','zai_error'].includes(e)){
  const s=upstream||httpStatus;
  let why=({400:'Провайдер отклонил параметры запроса или контекст.',401:'Ключ не принят.',402:'Бюджет или кредиты недоступны.',403:'Нет разрешения на модель или ключ.',404:provider==='openrouter'?'Нет подходящего маршрута модели при текущих требованиях цены и приватности.':'Модель или endpoint недоступны. Проверьте актуальный ID.',408:'Провайдер не ответил вовремя.',413:'Запрос слишком большой.',422:'Провайдер не принял формат запроса.',429:'Лимит или перегрузка провайдера.',500:'Внутренняя ошибка провайдера.',502:'Ошибка сервера провайдера.',503:'Провайдер временно недоступен.',504:'Тайм-аут провайдера.'})[s]||'Запрос не выполнен.';
  const code=typeof data.provider_code==='string'&&/^\d{3,5}$/.test(data.provider_code)?data.provider_code:'';
  return name+' · HTTP '+(knownStatuses.has(s)?s:'неизвестен')+(code?' · код '+code:'')+' · '+why+suffix;
 }
 if(httpStatus===546)return 'Supabase остановил Edge Function по ограничению ресурсов (HTTP 546).'+suffix;
 if(httpStatus===504)return 'Supabase или внешний сервер не ответил вовремя (HTTP 504).'+suffix;
 return '';
}
export function incompleteText(finish){
 if(finish==='MAX_TOKENS'||finish==='length')return cloudFailureText({error:'output_limit'});
 if(['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','content_filter'].includes(finish))return cloudFailureText({error:'content_filtered'});
 return 'Провайдер не подтвердил полное завершение ответа.';
}
export class CloudFailure extends Error {constructor(message){super(message);this.name='CloudFailure';}}
