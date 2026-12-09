
import {el} from '../ui.js';
import {keySourceName} from '../openrouter-status.js?v=2';
import {heading, group, field, action} from './components.js';
export function communityView(host, api) {
  host.append(heading('Community Keys','Подключите собственный OpenRouter API Key. Ключ хранится зашифрованным на сервере и не возвращается в браузер.'));
  if (!api.owner()) {host.append(el('p','','Войдите, чтобы управлять ключами.'));return;}
  const scope=api.epoch();
  const panel=group('OpenRouter');
  host.append(panel);
  const valid=()=>scope===api.epoch() && host.isConnected;
  let busy=false;
  async function run(actionName,values) {
    if(busy||!valid())return;
    busy=true;
    for(const b of panel.querySelectorAll('button,input,select'))b.disabled=true;
    try {
      const data=await api.community(actionName,values);
      if(valid())paint(data);
    } catch(e) {
      if(valid()) {
        panel.append(el('p','',e.message||'Не удалось выполнить операцию.'));
        for(const b of panel.querySelectorAll('button,input,select'))b.disabled=false;
      }
    } finally {busy=false;}
  }
  function paint(data) {
    panel.replaceChildren(el('h2','','OpenRouter'));
    panel.append(el('p','',data.enabled?'Личный режим доступен. Только бесплатные текстовые модели; провайдерские квоты сохраняются.':'Интеграция пока не включена администратором.'));
    const source=keySourceName(data.openrouter_source);
    if(Object.hasOwn(data,'openrouter_sources')){
      panel.append(el('p','','Источник для следующего запроса: '+(source?source+' Key':'нет доступного ключа')+' · квота провайдера не проверена.'));
      const available=Array.isArray(data.openrouter_sources)?data.openrouter_sources.map(keySourceName).filter(Boolean):[];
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
        void run('mode',{mode:value,share_consent:value==='shared'});
      }),action('Удалить ключ','archive',()=>{if(window.confirm('Удалить ключ из Axion? Для отзыва у провайдера удалите его также в OpenRouter.'))void run('delete');}));
      if(current.mode==='shared')panel.append(el('p','',data.community_enabled?'Общественный пилот активен для вашего ключа.':'Общественный режим сохранён; использование сообществом пока не разрешено.'));
    }
    const key=field(current?'Заменить API Key':'API Key','password');
    key.control.placeholder='sk-or-v1-…';
    key.control.autocomplete='off';key.control.spellcheck=false;key.control.maxLength=220;
    const save=action('Подключить личный ключ','plus',()=>{
      const value=key.control.value.trim();key.control.value='';
      if(value)void run('save',{key:value});
    });
    key.control.disabled=save.disabled=!data.enabled;
    panel.append(key.wrap,save,el('p','','Создайте отдельный ключ с нулевым бюджетом в OpenRouter; не отправляйте его в чат. При замене ключ становится личным.'));
  }
  panel.append(el('p','','Загрузка…'));
  void run();
}
