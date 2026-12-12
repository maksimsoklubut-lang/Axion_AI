import { $, el, button, icon, copy, download, sizeLabel, notify } from './ui.js';
import { safeLink } from './data.js';
const stageLabels = {
  connecting: 'Подключение',
  queued: 'Ожидание в очереди',
  queue: 'Ожидание в очереди',
  preparing_context: 'Подготовка контекста',
  thinking: 'Рассуждение',
  search: 'Поиск в интернете',
  searching: 'Поиск в интернете',
  reading: 'Чтение сайта',
  analyzing_sources: 'Анализ источников',
  calculator: 'Вычисление',
  tool: 'Выполнение инструмента',
  tool_start: 'Вызов инструмента',
  tool_result: 'Результат инструмента',
  creating_document: 'Создание документа',
  generating_file: 'Создание файла',
  analyzing_image: 'Анализ изображения',
  writing: 'Формирование ответа',
  completed: 'Завершено',
  cancelled: 'Остановлено',
  error: 'Ошибка',
  research_round: 'Раунд исследования',
  sources: 'Получены источники',
};
export const seconds = (ms) =>
  (Math.max(0, ms) / 1000).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' с';
export function activityInfo(event) {
  const phase = event.stage || event.state || event.type;
  if (event.type !== 'progress' && !Object.hasOwn(stageLabels, phase)) return null;
  const label = Object.hasOwn(stageLabels, phase) ? stageLabels[phase] : event.message;
  if (typeof label !== 'string' || !label) return null;
  const parts = [];
  if (Number.isInteger(event.round)) parts.push('Раунд ' + event.round);
  for (const key of ['query', 'title', 'message', 'result']) {
    if (typeof event[key] === 'string' && event[key] !== label && !parts.includes(event[key]))
      parts.push(event[key].slice(0, 700));
  }
  if (Array.isArray(event.sources)) parts.push('Источников: ' + event.sources.length);
  return { label: label.slice(0, 300), detail: parts.join(' · ').slice(0, 1100) };
}
function panel(label, glyph, cls = '') {
  const box = el('section', 'panel ' + cls),
    toggle = button(label, null, 'panel-summary'),
    title = el('span', '', label);
  const end = el('span', 'meta'),
    chev = icon('down', 'chev'),
    reveal = el('div', 'reveal'),
    clip = el('div'),
    content = el('div', 'panel-inner');
  content.id = 'panel-' + crypto.randomUUID();
  toggle.setAttribute('aria-controls', content.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.append(icon(glyph), title, end, chev);
  clip.append(content);
  reveal.append(clip);
  reveal.inert = true;
  box.append(toggle, reveal);
  function open(value) {
    reveal.classList.toggle('open', value);
    toggle.setAttribute('aria-expanded', String(value));
    reveal.inert = !value;
  }
  toggle.onclick = () => open(!reveal.classList.contains('open'));
  return { box, toggle, title, end, content, open };
}
export function activityPanel(events) {
  const p = panel('Ход работы', 'activity'),
    list = el('ol', 'events');
  p.content.append(list);
  function add(event) {
    const row = el('li');
    row.append(el('time', '', seconds(event.ms)), document.createTextNode(event.label));
    if (event.detail) row.append(el('p', '', event.detail));
    list.append(row);
    p.title.textContent = event.label;
    p.end.textContent = seconds(event.ms);
  }
  for (const event of events) add(event);
  return { ...p, add };
}
export function reasoningPanel(reason, ms) {
  const p = panel('Рассуждение', 'layers'),
    display = el('div', 'reason', reason);
  if (Number.isFinite(ms)) p.end.textContent = seconds(ms);
  p.content.append(display);
  return { ...p, display };
}
export function cleanSources(value) {
  const result = [],
    seen = new Set();
  for (const s of Array.isArray(value) ? value : []) {
    const url = safeLink(s?.url);
    if (!url || seen.has(url)) continue;
    const image = safeLink(s.favicon);
    const favicon =
      image?.startsWith('https:') && new URL(image).origin === new URL(url).origin
        ? image
        : undefined;
    seen.add(url);
    result.push({
      url,
      favicon,
      title: String(s.title || new URL(url).hostname),
      excerpt: String(s.excerpt || s.snippet || '').slice(0, 1400),
    });
  }
  return result;
}
function sourcesPanel(sources) {
  const p = panel('Источники · ' + sources.length, 'globe', 'sources'),
    list = el('ul');
  for (const [i, s] of sources.entries()) {
    const u = new URL(s.url),
      li = el('li'),
      a = el('a'),
      fallback = icon('globe'),
      host = u.hostname;
    a.href = s.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.append(fallback, document.createTextNode('[' + (i + 1) + '] ' + s.title));
    li.append(a, el('small', 'source-meta', host));
    // Favicons load only when the user expands sources, without credentials.
    if (s.favicon)
      p.toggle.addEventListener(
        'click',
        () => {
          const img = el('img');
          img.alt = '';
          img.crossOrigin = 'anonymous';
          img.referrerPolicy = 'no-referrer';
          img.onload = () => fallback.replaceWith(img);
          img.src = s.favicon;
        },
        { once: true },
      );
    if (s.excerpt) li.append(el('p', '', s.excerpt));
    list.append(li);
  }
  p.content.append(list);
  return p.box;
}
const families = {
  pdf: 'document',
  docx: 'document',
  xlsx: 'sheet',
  csv: 'sheet',
  pptx: 'slide',
  zip: 'archive',
  py: 'code',
  js: 'code',
  html: 'code',
  json: 'code',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
};
const textTypes = new Set([
  'txt',
  'md',
  'csv',
  'json',
  'py',
  'js',
  'ts',
  'css',
  'html',
  'xml',
  'svg',
  'yaml',
  'yml',
  'log',
]);
const images = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
let previewURL;
export function clearPreview() {
  $('previewBody').replaceChildren();
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = null;
}
function fileCard(f, context) {
  const name = String(f.name || 'Файл'),
    ext = name.split('.').pop().toLowerCase(),
    family = Object.hasOwn(families, ext) ? families[ext] : 'file';
  const card = el('div', 'file-card'),
    info = el('span', 'file-info', name),
    meta = el(
      'small',
      '',
      [ext.toUpperCase(), sizeLabel(f.size ?? f.bytes)].filter(Boolean).join(' · '),
    );
  card.dataset.family = family;
  info.append(meta);
  card.append(
    icon(
      family === 'image'
        ? 'image'
        : family === 'code'
          ? 'code'
          : family === 'archive'
            ? 'archive'
            : 'file',
    ),
    info,
  );
  const accountEpoch = context.epoch();
  const allowed = () => context.epoch() === accountEpoch && context.canFetch(f);
  const dl = button('Скачать файл', 'download'),
    pv = button('Предпросмотр', 'eye');
  const update = () => {
    dl.disabled = pv.disabled = !allowed();
    if (dl.disabled) dl.title = 'Доступно в исходной сессии сервера';
  };
  update();
  card.append(dl);
  if (textTypes.has(ext) || family === 'image') card.append(pv);
  async function get(preview) {
    if (!allowed()) return;
    dl.disabled = pv.disabled = true;
    meta.textContent = 'Загрузка…';
    try {
      const loaded = await context.file(f);
      if (!allowed()) return;
      if (!preview) download(loaded, name);
      else {
        const body = $('previewBody');
        clearPreview();
        if (images.has(loaded.type)) {
          const img = el('img', 'preview-image');
          img.alt = name;
          previewURL = URL.createObjectURL(loaded);
          img.src = previewURL;
          body.append(img);
        } else if (textTypes.has(ext)) {
          const value = await loaded.slice(0, 256000).text();
          if (!allowed()) return;
          if (ext === 'html') {
            const { htmlPreview } = await import('./preview.js');
            if (!allowed()) return;
            body.append(htmlPreview(value, name));
          } else body.append(el('pre', 'preview-text', value));
          if (loaded.size > 256000) body.append(el('p', '', 'Показаны первые 256 КБ.'));
        } else throw Error('Для этого формата доступно только скачивание.');
        $('previewTitle').textContent = name;
        $('preview').showModal();
      }
      meta.textContent = (preview ? 'Просмотр' : 'Скачано') + ' · ' + sizeLabel(loaded.size);
    } catch (e) {
      if (card.isConnected) {
        meta.textContent = 'Ошибка загрузки';
        notify(e.message);
      }
    } finally {
      update();
    }
  }
  dl.onclick = () => get(false);
  pv.onclick = () => get(true);
  return card;
}
export function author() {
  const h = el('div', 'who'),
    img = el('img');
  img.src = 'icon.svg';
  img.alt = '';
  img.width = 23;
  img.height = 23;
  h.append(img, 'Axion');
  return h;
}
export function messageNode(m, context) {
  const user = m.role === 'user',
    box = el('article', 'message ' + (user ? 'user' : 'assistant'));
  box.setAttribute('aria-label', user ? 'Ваше сообщение' : 'Ответ Axion');
  const taskId = !user && m.meta?.match(/^Axion Agent · ([a-f0-9-]{36})$/i)?.[1];
  if (!user) {
    const heading = author();
    if (taskId) heading.append(' Agent');
    box.append(heading);
  }
  if (m.activity?.length) box.append(activityPanel(m.activity).box);
  if (m.reason) box.append(reasoningPanel(m.reason, m.thinkingMs).box);
  const body = el('div', 'body');
  box.append(body);
  const sources = cleanSources(m.sources);
  if (user && !/(^|\n)#{1,6} |`|\*\*|(^|\n)> |(^|\n)\|/.test(m.content))
    body.textContent = m.content;
  else if (m.content) {
    body.classList.add('formatted');
    body.textContent = m.content;
    import('./markdown.js').then(({ markdown }) => {
      if (body.isConnected) markdown(body, m.content, sources);
    });
  }
  for (const f of m.attachments || []) {
    const tag = el('div', 'attachment');
    tag.append(icon('clip'), el('span', '', f.name));
    box.append(tag);
  }
  for (const f of m.artifacts || []) box.append(fileCard(f, context));
  if (sources.length) box.append(sourcesPanel(sources));
  if (taskId && context.openTask) {
    const open = button('Открыть задачу', 'branch', 'ws-button');
    open.append('Открыть задачу');
    open.dataset.agentOpen = taskId;
    open.onclick = () => context.openTask(taskId);
    box.append(open);
    if (m.content === 'Рабочая область задачи') {
      body.remove();
      return box;
    }
  }
  if ((m.meta && !taskId) || m.incomplete)
    box.append(
      el(
        'div',
        'meta',
        [taskId ? '' : m.meta, m.incomplete ? 'Ответ не завершён' : ''].filter(Boolean).join(' · '),
      ),
    );
  const actions = el('div', 'message-actions');
  const operations = [
    ['copy', 'Копировать', () => copy(m.content)],
    [
      'download',
      'Скачать Markdown',
      () => download(new Blob([m.content], { type: 'text/markdown' }), 'axion-message.md'),
    ],
    ['branch', 'Создать ветку', () => context.action('branch', m)],
    ['trash', 'Удалить сообщение', () => context.action('delete', m)],
  ];
  operations.splice(
    1,
    0,
    user
      ? ['compose', 'Изменить и отправить', () => context.action('edit', m)]
      : ['retry', 'Повторить ответ', () => context.action('retry', m)],
  );
  for (const [glyph, label, act] of operations) {
    const b = button(label, glyph);
    b.onclick = act;
    actions.append(b);
  }
  box.append(actions);
  return box;
}
