import { $, el, icon } from '../ui.js';
import { explorerModels, canSelect, thinkingModes, THINKING_LABELS } from './registry.js?v=guest-gemma-1';
import {keySourceName,failureText,activeBackoff,keyProvider,routeKeySource} from '../openrouter-status.js?v=4';
import { row, readScoped, saveScoped } from './components.js';
export function showExplorer(api) {
  const d = $('explorer'),
    input = $('modelQuery'),
    list = $('modelList'),
    scope = api.scope();
  const favorites = new Set(readScoped(scope, 'stars', []));
  let only = false;
  function paint() {
    if (scope !== api.scope()) return d.close();
    list.replaceChildren();
    let group = null;
    const route = api.route(),
      records = readScoped(scope, 'usage', []);
    const simple=document.documentElement.dataset.interface!=='advanced';
    const all=explorerModels(route);
    for (const m of all) {
      if(!api.owner()&&m.id==='auto')continue;
      if(simple&&api.owner()&&route&&!canSelect(m.id,route))continue;
      if (
        (only && !favorites.has(m.id)) ||
        !(m.name + ' ' + m.group).toLowerCase().includes(input.value.toLowerCase())
      )
        continue;
      if (group !== m.group) {
        group = m.group;
        list.append(el('h3', 'ws-kicker', group));
        if(!simple&&(group==='Google · Gemini'||group==='Google · Gemma'))list.append(el('p','','Источник Google: '+(keySourceName(route?.googleSource)||'не подтверждён')+' · доступны по настройкам: '+(route?.googleSources||[]).map(keySourceName).filter(Boolean).join(', ')+' · квота проверяется при запросе.'));
        if(!simple&&group==='NVIDIA NIM · Test')list.append(el('p','','Серверный ключ · только разрешённые разработчики и тестеры · доступность модели проверяется при запросе.'));
        if(!simple&&group==='OpenRouter · Free')list.append(el('p','', 'Источник: '+(keySourceName(route?.openrouterSource)||'не подтверждён')+' · доступные по настройкам: '+(route?.openrouterSources||[]).map(keySourceName).filter(Boolean).join(', ')+' · квота проверяется при запросе.'));
      }
      const requiresLogin=!api.owner()&&!['gemma-4-26b-a4b-it','gemma-4-31b-it'].includes(m.id);
      const enabled = canSelect(m.id, route),
        line = el('div', 'explorer-row');
      const failure=keyProvider(m.id)?api.openrouterFailure?.(m.id,route):null;
      const detail = activeBackoff(failure,m.id,routeKeySource(m.id,route)) ? 'Пауза' :
        requiresLogin?'Требуется вход':m.id === 'auto' ? 'Автоматический выбор' : enabled ? (!api.owner()?'Без регистрации':'Доступна') : 'Нет подключения';
      const usage = records.filter((r) => r.status === 'done' && r.model === m.id).length;
      const description =
        m.description + (enabled && m.id!=='auto' ? ' · Thinking: '+thinkingModes(m.id,route).map(x=>THINKING_LABELS[x]).join('/') : '') + (failure ? ' · '+failureText(failure) : '') +
        (m.id === 'local' && route?.vision ? ' Vision доступен.' : '') +
        (usage ? ' · Ответов на устройстве: ' + usage : '');
      const b = row(m.name, simple?(failure?failureText(failure):m.id==='auto'?'Автоматический выбор модели':m.group):description, m.icon, () => {
        if (api.choose(m.id)) d.close();
      });
      b.disabled = (!enabled&&!requiresLogin) || api.locked();
      b.setAttribute('aria-pressed', String(m.id === api.model()));
      const tag = el('span', 'model-state', m.id === api.model() ? 'Выбрана' : detail);
      b.append(tag);
      const star = el('button', 'star', favorites.has(m.id) ? '★' : '☆');
      star.type = 'button';
      star.ariaLabel = 'Избранное: ' + m.name;
      star.setAttribute('aria-pressed', String(favorites.has(m.id)));
      star.onclick = () => {
        if (favorites.has(m.id)) favorites.delete(m.id);
        else favorites.add(m.id);
        saveScoped(scope, 'stars', [...favorites]);
        paint();
      };
      line.append(b);if(!simple)line.append(star);
      list.append(line);
    }
    if (!list.children.length) list.append(el('p', '', 'Модели не найдены.'));
  }
  document.addEventListener('workspace-route-status', paint);
  d.addEventListener('close', () => document.removeEventListener('workspace-route-status', paint), {
    once: true,
  });
  input.value = '';
  input.oninput = paint;
  const filter = $('modelStars');
  filter.hidden=document.documentElement.dataset.interface!=='advanced';
  filter.setAttribute('aria-pressed', 'false');
  filter.onclick = () => {
    only = !only;
    filter.setAttribute('aria-pressed', String(only));
    paint();
  };
  paint();
  if (!d.open) d.showModal();
  input.focus();
}
