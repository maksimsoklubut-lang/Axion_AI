import { adminEntry } from './admin.js';
import { $, el, preference, setPreference, notify } from '../ui.js';
import { action, field } from './components.js';
import { interfaceDefaults } from './registry.js?v=router-clean-1';
import { settings } from '../shell.js';

export function initPreferences(api, refresh) {
  const panes = document.querySelector('.settings-content'),
    nav = $('categories');
  function create(key, title) {
    const b = el('button', '', title);
    b.dataset.section = key;
    nav.append(b);
    const pane = el('section');
    pane.dataset.pane = key;
    pane.hidden = true;
    pane.append(el('h3', '', title));
    panes.append(pane);
    return pane;
  }
  function move(key, title, ids) {
    const pane = create(key, title);
    for (const id of ids) {
      const n = $(id);
      if (n) pane.append(n.closest('label.field') || n);
    }
    return pane;
  }
  function pref(pane, key, label, options) {
    const f = field(label, options);
    f.control.id = 'ws-' + key;
    if (options === 'checkbox')
      f.control.checked = preference(key, interfaceDefaults[key]) === 'true';
    else {
      f.control.replaceChildren();
      for (const [v, t] of options) f.control.add(new Option(t, v));
      f.control.value = preference(key, interfaceDefaults[key]);
    }
    f.control.onchange = () => {
      const v = options === 'checkbox' ? String(f.control.checked) : f.control.value;
      setPreference(key, v);
      document.documentElement.dataset[key] = v;
      refresh();
    };
    pane.append(f.wrap);
  }
  pref(document.querySelector('[data-pane=appearance]'), 'interface', 'Интерфейс', [['simple','Простой'],['advanced','Расширенный']]);
  pref(document.querySelector('[data-pane=appearance]'), 'accent', 'Акцент', [
    ['violet', 'Лаванда'],
    ['mint', 'Мята'],
    ['amber', 'Янтарь'],
  ]);
  const modelPane = create('models', 'Модели');
  modelPane.append(
    action('Открыть Model Explorer', 'layers', () => {
      $('prefs').close();
      api.explore();
    }),
  );
  const tools = create('tools', 'Инструменты');
  tools.append(
    el(
      'p',
      '',
      'Вложения, поиск и анализ документов доступны при подключении к Kaggle. Облачные модели принимают текст.',
    ),
  );
  const home = create('personal', 'Главная');
  for (const [k, l] of [
    ['homeStatus', 'Серверы'],
    ['homeTools', 'Быстрый старт'],
    ['homeRecent', 'Недавние чаты'],
    ['homeProjects', 'Недавние проекты'],
  ])
    pref(home, k, l, 'checkbox');
  const privacy = create('privacy', 'Конфиденциальность');
  privacy.append(
    el(
      'p',
      '',
      'При переходе на облако Axion запрашивает согласие на передачу текста и контекста Google. Черновики проектов, шаблоны и личная статистика хранятся на этом устройстве отдельно для каждого аккаунта.',
    ),
  );
  const data = create('data', 'Данные');
  data.append(
    action('Импорт истории', 'archive', () => $('import').click()),
    action('Экспорт истории', 'download', () => $('export').click()),
  );
  move('accessibility', 'Доступность', ['font', 'reduce']);
  const perf = move('performance', 'Производительность', ['historyPage']);
  pref(perf, 'lite', 'Облегчённый интерфейс', 'checkbox');
  const connection = create('connections', 'Подключения');
  connection.append(action('Диагностика подключения', 'server', () => settings('advanced')));
  connection.append(adminEntry(api));
  const advanced = document.querySelector('[data-pane=advanced]');
  advanced.append(
    action('Восстановить оформление', 'retry', () => {
      if (
        !confirm(
          'Сбросить тему, размер текста, плотность, движение, акцент и вид главной страницы?',
        )
      )
        return;
      for (const [key, val] of Object.entries({
        theme: 'dark',
        font: 'normal',
        density: 'normal',
        motion: 'full',
        reduce: 'false',
        ...interfaceDefaults,
      })) {
        const n = $('ws-' + key) || $(key);
        if (!n) continue;
        if (n.type === 'checkbox') n.checked = val === 'true';
        else n.value = val;
        n.dispatchEvent(new Event('change'));
      }
      notify('Оформление восстановлено.');
    }),
  );
  const query = field('Найти настройку', 'search');
  query.wrap.classList.add('advanced-settings-search');
  query.control.id = 'settingsQuery';
  $('prefs').querySelector('.settings-grid').before(query.wrap);
  query.control.oninput = () => {
    const term = query.control.value.toLowerCase().trim();
    let first;
    nav.querySelectorAll('button').forEach((b) => {
      const p = panes.querySelector('[data-pane="' + b.dataset.section + '"]');
      b.hidden =
        !!term &&
        !p.textContent.toLowerCase().includes(term) &&
        !b.textContent.toLowerCase().includes(term);
      if (!b.hidden && !first) first = b;
    });
    if (first) settings(first.dataset.section);
    else panes.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = true));
    $('settingsEmpty').hidden = !!first;
  };
  const msg = el('p', '', 'Совпадений нет.');
  msg.id = 'settingsEmpty';
  msg.hidden = true;
  panes.append(msg);
  $('prefs').addEventListener('close', () => {
    query.control.value = '';
    nav.querySelectorAll('button').forEach((b) => (b.hidden = false));
    msg.hidden = true;
  });
}
