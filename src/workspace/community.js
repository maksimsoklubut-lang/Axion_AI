
import {el} from '../ui.js';
import {keySourceName} from '../openrouter-status.js?v=3';
import {heading, group, field, action} from './components.js';
export function communityView(host, api) {
  host.append(heading('Community Keys','Подключите ключ OpenRouter или Google AI Studio. Ключи зашифрованы на сервере, не возвращаются в браузер и управляются независимо.'));
  if (!api.owner()) {host.append(el('p','','Войдите, чтобы управлять ключами.'));return;}
  mountProvider(host,api,'openrouter');
  mountProvider(host,api,'google');
}
function mountProvider(host,api,provider) {
  const google=provider==='google',name=google?'Google AI Studio':'OpenRouter';
  const scope=api.epoch();
  const panel=group(name);
  host.append(panel);
  const valid=()=>scope===api.epoch() && host.isConnected;
  let busy=false;
  async function run(actionName,values) {
    if(busy||!valid())return;
    busy=true;
    for(const b of panel.querySelectorAll('button,input,select'))b.disabled=true;
    try {
      const data=await api.community(actionName,values,provider);
      if(valid())paint(data);
    } catch(e) {
      if(valid()) {
        panel.append(el('p','',e.message||'Не удалось выполнить операцию.'));
        for(const b of panel.querySelectorAll('button,input,select'))b.disabled=false;
      }
    } finally {busy=false;}
  }
  function paint(data) {
    panel.replaceChildren(el('h2','',name));
    panel.append(el('p','',data.enabled?(google?'Личный режим доступен. Текстовые Gemini/Gemma. Новые Gemini требуют отдельного разрешения. При активном биллинге возможны расходы; лимиты Axion и Google сохраняются.':'Личный режим доступен. Только бесплатные текстовые модели; провайдерские квоты сохраняются.'):'Интеграция пока не включена администратором.'));
    const source=keySourceName(data[provider+'_source']);
    if(Object.hasOwn(data,provider+'_sources')){
      panel.append(el('p','','Источник для следующего запроса: '+(source?source+' Key':'нет доступного ключа')+' · квота провайдера не проверена.'));
      const available=Array.isArray(data[provider+'_sources'])?data[provider+'_sources'].map(keySourceName).filter(Boolean):[];
      panel.append(el('p','','Доступны по настройкам: '+(available.join(', ')||'—')+'. Приоритет Personal → Community → Server; лимит не вызывает автоматическую смену ключа.'));
    }
    panel.append(action('Обновить состояние','refresh',()=>void run()));
    const current=data.key;
    if(current) {
      panel.append(el('p','','Ключ сохранён · '+({personal:'личный',shared:'общественный',paused:'отключён'}[current.mode]||'—')));
      panel.append(el('p','','Личных попыток: '+current.personal_attempts+' · общественных: '+current.community_attempts));
      const mode=field('Режим',['Личный','Общественный','Отключён'],({personal:'Личный',shared:'Общественный',paused:'Отключён'}[current.mode]));
      panel.append(mode.wrap,action('Сохранить режим','plus',()=>{
        const value=({'Личный':'personal','Общественный':'shared','Отключён':'paused'}[mode.control.value]);
        if(value==='shared' && !window.confirm('Разрешить использовать квоту ключа другим пользователям? Вы отвечаете за активность ключа и можете отозвать доступ. Общественный режим активируется только после разрешения провайдера.'))return;
        if(google && value==='shared' && !window.confirm('Подтверждаю разрешённость общественного использования, активный платный режим при необходимости и ответственность за возможные расходы проекта Google.'))return;
        void run('mode',{mode:value,share_consent:value==='shared',billing_ack:google&&value==='shared'});
      }),action('Удалить ключ','archive',()=>{if(window.confirm('Удалить ключ из Axion? Для отзыва у провайдера удалите его также в '+name+'.'))void run('delete');}));
      if(google && Object.hasOwn(current,'advanced_allowed')) {
        const opt=action(current.advanced_allowed?'Отключить новые Gemini':'Разрешить новые Gemini','spark',()=>{
          const enabled=!current.advanced_allowed;
          if(enabled&&!window.confirm('Разрешить Gemini 3 Flash Preview, 3.6 Flash, 3.8 Flash и 4 Hydrogen для этого ключа? При общественном режиме другие пользователи также смогут расходовать бюджет проекта на эти модели.'))return;
          void run('advanced',{enabled,billing_ack:enabled});
        });
        opt.disabled=!current.advanced_allowed && data.advanced_enabled!==true;
        panel.append(el('p','','Новые модели: '+(current.advanced_allowed?'разрешены владельцем':'не разрешены')),opt);
      }
      if(current.mode==='shared')panel.append(el('p','',data.community_enabled?'Общественный пилот активен для вашего ключа.':'Общественный режим сохранён; использование сообществом пока не разрешено.'));
    }
    const key=field(current?'Заменить API Key':'API Key','password');
    key.control.placeholder=google?'Google API key…':'sk-or-v1-…';
    key.control.autocomplete='off';key.control.spellcheck=false;key.control.maxLength=220;
    const save=action('Подключить личный ключ','plus',()=>{
      const value=key.control.value.trim();key.control.value='';
      if(!value)return;
      if(google && !window.confirm('Подтверждаю, что имею право использовать этот ключ, соблюдаю условия Google и принимаю возможные расходы. Использую отдельный проект с настроенным бюджетом.'))return;
      void run('save',{key:value,billing_ack:google});
    });
    key.control.disabled=save.disabled=!data.enabled;
    panel.append(key.wrap,save,el('p','',google?'Создайте отдельный ключ Google AI Studio для разрешённого проекта, настройте бюджет и ограничения. Axion не может проверить тариф по ключу. Не отправляйте ключ в чат. Замена возвращает личный режим.':'Создайте отдельный ключ с нулевым бюджетом в OpenRouter; не отправляйте его в чат. При замене ключ становится личным.'));
  }
  panel.append(el('p','','Загрузка…'));
  void run();
}
