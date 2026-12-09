import { el, notify } from '../ui.js';
import { action, heading, field, group, row, empty, readScoped, saveScoped } from './components.js';
import { models } from './registry.js';
const imageFields = [
  ['Режим', ['Text-to-Image', 'Image-to-Image', 'Inpainting', 'Outpainting', 'Upscaling']],
  ['Positive prompt', 'textarea'],
  ['Negative prompt', 'textarea'],
  ['Модель', 'text'],
  ['Разрешение', 'text'],
  ['Соотношение сторон', ['1:1', '16:9', '9:16', '4:3']],
  ['Seed', 'number'],
  ['Steps', 'number'],
  ['CFG', 'number'],
  ['Sampler', 'text'],
  ['Scheduler', 'text'],
  ['Batch size', 'number'],
  ['LoRA', 'text'],
  ['Исходное изображение', 'file'],
];
const videoFields = [
  ['Режим', ['Text-to-Video', 'Image-to-Video']],
  ['Сценарий', 'textarea'],
  ['Модель (планируемая)', ['LTX-2']],
  ['Начальный кадр', 'file'],
  ['Конечный кадр', 'file'],
  ['Длительность, с', 'number'],
  ['FPS', 'number'],
  ['Разрешение', 'text'],
  ['Seed', 'number'],
  ['Движение камеры', 'text'],
  ['Timeline · заметки', 'textarea'],
];
const agentFields = [
  ['Название', 'text'],
  ['Описание', 'text'],
  ['Системные инструкции', 'textarea'],
  ['Основная модель', models.map((m) => m.name)],
  [
    'Вспомогательная модель',
    ['Без модели', ...models.map((m) => m.name), 'Nanbeige4.3-3B (планируется)'],
  ],
  ['План выполнения', 'textarea'],
  ['Лимит итераций', 'number'],
  ['Разрешить поиск', 'checkbox'],
  ['Разрешить чтение файлов', 'checkbox'],
  ['Подтверждать важные действия', 'checkbox', true],
];
function draftForm(section, api, key, spec, onMedia, onSave) {
  const scope = api.scope(),
    draft = readScoped(scope, key, {}),
    form = el('form', 'ws-form'),
    controls = [];
  const advanced = el('details', 'advanced-form'),
    fields = el('div', 'ws-form');
  advanced.append(el('summary', '', 'Дополнительные параметры'), fields);
  for (const [label, type, initial] of spec) {
    const f = field(label, type);
    controls.push([label, f.control]);
    if (type === 'checkbox') f.control.checked = draft[label] ?? initial ?? false;
    else if (type === 'file') {
      f.control.accept = 'image/png,image/jpeg,image/webp,image/avif';
      f.control.onchange = () => {
        const file = f.control.files[0];
        if (!file) return;
        if (
          !['image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(file.type) ||
          file.size > 8000000
        ) {
          notify('Выберите растровое изображение до 8 МБ.');
          return;
        }
        onMedia?.(file, label);
      };
    } else if (draft[label] !== undefined) f.control.value = draft[label];
    if (type === 'textarea') f.wrap.classList.add('span-two');
    if (
      [
        'Seed',
        'Steps',
        'CFG',
        'Sampler',
        'Scheduler',
        'Batch size',
        'LoRA',
        'Timeline · заметки',
      ].includes(label)
    )
      fields.append(f.wrap);
    else form.append(f.wrap);
  }
  if (fields.children.length) form.append(advanced);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (api.scope() !== scope) return;
    const values = Object.fromEntries(
      controls
        .filter(([, n]) => n.type !== 'file')
        .map(([k, n]) => [k, n.type === 'checkbox' ? n.checked : n.value]),
    );
    saveScoped(scope, key, values);
    onSave?.(values);
    notify('Черновик сохранён на устройстве.');
  };
  form.append(action('Сохранить черновик', 'check', () => form.requestSubmit()));
  section.append(form);
}
function unavailable(label) {
  const b = el('button', 'ws-button', label);
  b.disabled = true;
  return b;
}
export function studioView(host, api) {
  let mode = 'image';
  function draw() {
    host.replaceChildren(
      heading('Студия', 'Параметры генерации можно сохранить как локальный черновик.'),
    );
    const tabs = el('div', 'ws-toolbar');
    for (const [id, title, glyph] of [
      ['image', 'Изображение', 'image'],
      ['video', 'Видео', 'layers'],
    ]) {
      const b = action(title, glyph, () => {
        mode = id;
        draw();
      });
      b.setAttribute('aria-pressed', String(mode === id));
      tabs.append(b);
    }
    host.append(tabs);
    const columns = el('div', 'lab-columns'),
      params = group(mode === 'image' ? 'Image Studio' : 'Video Studio'),
      preview = group('Предпросмотр');
    const canvas = el('div', 'studio-canvas'),
      mark = el('span', 'frame-mark');
    mark.append(el('span', '', mode === 'image' ? 'Исходное изображение' : 'Исходный кадр'));
    canvas.append(mark);
    preview.append(canvas);
    let version = 0;
    draftForm(
      params,
      api,
      'studio-' + mode,
      mode === 'image' ? imageFields : videoFields,
      (file, label) => {
        const mine = ++version,
          reader = new FileReader();
        reader.onload = () => {
          if (version !== mine || !canvas.isConnected) return;
          const img = el('img');
          img.alt = label + ' · ' + file.name;
          img.src = reader.result;
          canvas.replaceChildren(img);
        };
        reader.readAsDataURL(file);
      },
    );
    preview.append(
      empty(
        'В разработке',
        'Генерация станет доступна после подключения мультимедийного сервера.',
        mode === 'image' ? 'image' : 'layers',
      ),
      unavailable('Начать генерацию'),
      el('h3', '', 'Очередь'),
      el('p', '', 'Нет заданий.'),
      el('h3', '', mode === 'image' ? 'Галерея' : 'Timeline'),
      el('p', '', 'Нет результатов.'),
    );
    columns.append(params, preview);
    host.append(columns);
  }
  draw();
}
export function agentsView(host, api) {
  host.append(
    heading('Агенты', 'Поисковый агент выполняет задачи в чате. Шаблоны сохраняются на этом устройстве.'),
  );
  const scope = api.scope(),
    agents = readScoped(scope, 'agents', [{ id: 'spec', title: 'Мой агент' }]);
  let selected = agents[0];
  const toolbar = el('div', 'ws-toolbar'),
    pick = field('Черновик агента', []),
    desk = el('div', 'lab-columns');
  const runs = group('Выполнение');
  runs.append(
    el('p','','Агент планирует поиск, проверяет результаты и формирует ответ с источниками. Действия ограничены чтением поисковых фрагментов.'),
    action('Открыть Agent Auto','arrow',()=>api.compose('','auto')),
    action('Начать исследование','globe',()=>api.compose('','deep')),
    el('p','','Сохранённые конфигурации пока являются шаблонами, а не произвольными исполняемыми агентами. Остановить выполнение можно в чате.'),
  );
  const saveNames = () => saveScoped(scope, 'agents', agents);
  function options() {
    pick.control.replaceChildren();
    for (const a of agents) pick.control.add(new Option(a.title, a.id));
    pick.control.value = selected.id;
  }
  function draw() {
    const form = group('Конфигурация агента');
    draftForm(form, api, 'agent-' + selected.id, agentFields, null, (values) => {
      selected.title = values['Название']?.trim() || selected.title;
      saveNames();
      options();
    });
    options();
    desk.replaceChildren(form, runs);
  }
  pick.control.onchange = () => {
    selected = agents.find((a) => a.id === pick.control.value);
    draw();
  };
  toolbar.append(
    pick.wrap,
    action('Новый агент', 'plus', () => {
      selected = { id: crypto.randomUUID(), title: 'Агент ' + (agents.length + 1) };
      agents.push(selected);
      saveNames();
      draw();
    }),
  );
  host.append(toolbar, desk);
  draw();
}
export function researchView(host, api) {
  host.append(
    heading('Исследования', 'Сформулируйте задачу и передайте её в исследовательский режим чата.'),
  );
  const brief = group('Исследовательское задание'),
    task = field('Вопрос', 'textarea'),
    requirements = field('Требования к источникам', 'textarea'),
    plan = field('План исследования', 'textarea');
  const scope = api.scope(),
    fields = [task, requirements, plan],
    draft = readScoped(scope, 'brief', []);
  fields.forEach((f, i) => {
    f.control.value = draft[i] || '';
    brief.append(f.wrap);
  });
  const save = () =>
    saveScoped(
      scope,
      'brief',
      fields.map((f) => f.control.value),
    );
  if (api.route()?.provider === 'gemini' && !api.route()?.webSearch)
    brief.append(
      el(
        'p',
        '',
        'Поиск не настроен на облачном сервере. Подключите Brave Search API или Kaggle.',
      ),
    );
  brief.append(
    action('Сохранить', 'check', () => {
      save();
      notify('Задание сохранено.');
    }),
    action('Подготовить запрос', 'arrow', () => {
      if (!task.control.value.trim()) return task.control.focus();
      save();
      api.compose(
        fields
          .map((f) => f.control.value.trim())
          .filter(Boolean)
          .join('\n\n'),
        'deep',
      );
    }),
  );
  const sources = group('Источники и отчёты');
  let count = 0;
  for (const c of api.chats())
    for (const m of c.messages || [])
      if (m.sources?.length) {
        count++;
        sources.append(
          row(c.title, m.sources.length + ' источников · открыть отчёт', 'globe', () =>
            api.openChat(c.id),
          ),
        );
      }
  if (!count)
    sources.append(
      empty(
        'Нет загруженных отчётов',
        'Источники и этапы анализа появляются по событиям сервера.',
        'globe',
      ),
    );
  const cols = el('div', 'lab-columns');
  cols.append(brief, sources);
  host.append(cols);
}
