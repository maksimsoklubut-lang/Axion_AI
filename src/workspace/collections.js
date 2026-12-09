import { el, notify, download } from '../ui.js';
import { action, heading, field, group, row, empty, readScoped, saveScoped } from './components.js';
import { modelName } from './registry.js';
export function filesView(host, api) {
  host.append(heading('Файлы', 'Вложения и результаты из загруженных бесед.'));
  const toolbar = el('div', 'ws-toolbar'),
    query = field('Поиск файлов', 'search'),
    list = group('Файлы бесед');
  toolbar.append(
    query.wrap,
    action('Загрузить всю историю', 'retry', async () => {
      const scope = api.scope();
      try {
        await api.hydrate(api.chats());
        if (api.scope() === scope && host.isConnected) paint();
      } catch {
        if (api.scope() === scope) notify('Не удалось загрузить список файлов.');
      }
    }),
  );
  host.append(toolbar, list);
  function paint() {
    list.replaceChildren();
    let count = 0;
    for (const c of api.chats())
      for (const m of c.messages || [])
        for (const f of [...(m.attachments || []), ...(m.artifacts || [])]) {
          if (!String(f.name).toLowerCase().includes(query.control.value.toLowerCase())) continue;
          count++;
          list.append(row(f.name, c.title, 'file', () => api.openChat(c.id)));
        }
    if (!count)
      list.append(
        empty(
          'Файлы не найдены',
          'Прикрепите файл в локальном чате или откройте беседу с артефактом.',
          'file',
        ),
      );
  }
  query.control.oninput = paint;
  paint();
}
export function libraryView(host, api) {
  const scope = api.scope(),
    items = readScoped(scope, 'prompts', []);
  host.append(
    heading('Библиотека', 'Сохранённые запросы для повторного использования на этом устройстве.'),
  );
  const box = group('Новый шаблон'),
    title = field('Название', 'text'),
    body = field('Текст запроса', 'textarea'),
    list = group('Мои шаблоны');
  box.append(
    title.wrap,
    body.wrap,
    action('Сохранить шаблон', 'plus', () => {
      if (!title.control.value.trim()) return title.control.focus();
      if (!body.control.value.trim()) return body.control.focus();
      items.unshift({ title: title.control.value.trim(), text: body.control.value.trim() });
      saveScoped(scope, 'prompts', items);
      title.control.value = '';
      body.control.value = '';
      draw();
    }),
  );
  function draw() {
    list.replaceChildren(el('h2', '', 'Мои шаблоны'));
    if (!items.length)
      list.append(
        empty('Пока нет шаблонов', 'Сохранённые запросы можно открыть в новом чате.', 'book'),
      );
    for (const item of items)
      list.append(row(item.title, item.text.slice(0, 100), 'book', () => api.compose(item.text)));
  }
  draw();
  const cols = el('div', 'lab-columns');
  cols.append(box, list);
  host.append(cols);
}
export function analyticsView(host, api) {
  const records = readScoped(api.scope(), 'usage', []);
  host.append(heading('Личная статистика', 'Последние 180 попыток генерации в этом браузере.'));
  const metrics = el('div', 'metric-grid');
  function metric(label, value) {
    const m = el('div', 'metric');
    m.append(el('small', '', label), el('strong', '', value ?? 'Нет данных'));
    metrics.append(m);
  }
  metric('Запросы', records.length);
  metric('Успешные', records.filter((r) => r.status === 'done').length);
  metric('Ошибки', records.filter((r) => r.status === 'error').length);
  metric('Остановлены', records.filter((r) => r.status === 'cancelled').length);
  const recent = records.at(-1);
  metric('Входные токены', recent?.input);
  metric('Выходные токены', recent?.output);
  metric('Токенов в секунду', recent?.tps?.toFixed(1));
  metric('До первого текста', recent?.ttft == null ? null : recent.ttft + ' мс');
  metric(
    'Время ответа',
    recent?.duration == null ? null : (recent.duration / 1000).toFixed(1) + ' с',
  );
  metric('Остаток квоты', null);
  host.append(metrics);
  const connectivity = group('Подключения');
  connectivity.append(
    row('Kaggle', api.localState(), 'server'),
    row(
      'Cloud Router',
      api.route()?.provider === 'gemini'
        ? 'Доступно'
        : api.local()
          ? 'Резерв'
          : 'Нет подтверждения',
      'layers',
    ),
  );
  const byModel = group('Использование моделей'),
    counts = new Map();
  for (const record of records)
    if (record.model) counts.set(record.model, (counts.get(record.model) || 0) + 1);
  for (const [id, count] of counts)
    byModel.append(row(modelName(id) || id, String(count), 'activity'));
  if (!counts.size) byModel.append(el('p', '', 'Нет данных'));
  const details = el('div', 'lab-columns');
  details.append(connectivity, byModel);
  host.append(details);
  const history = group('История запросов');
  for (const r of records.slice(-30).reverse())
    history.append(
      row(
        modelName(r.model) || r.model || 'Модель не указана',
        new Date(r.date).toLocaleString('ru') +
          ' · ' +
          { done: 'Завершено', error: 'Ошибка', cancelled: 'Остановлено' }[r.status],
        'activity',
      ),
    );
  if (!records.length)
    history.append(empty('Нет данных', 'Статистика появится после отправки запроса.', 'activity'));
  host.append(history);
}
export function exportConversation(chat, format) {
  if (!chat) return;
  const md = format === 'md';
  const content =
    format === 'json'
      ? JSON.stringify({ version: 2, chats: [chat] }, null, 2)
      : (md ? '# ' : '') +
        chat.title +
        '\n\n' +
        chat.messages
          .map((m) => {
            const sources = (m.sources || []).map(
              (s, i) => '[' + (i + 1) + '] ' + s.title + ' — ' + s.url,
            );
            return (
              (md ? '## ' : '') +
              (m.role === 'user' ? 'Вы' : 'Axion') +
              '\n\n' +
              m.content +
              (sources.length ? '\n\n' + sources.join('\n') : '')
            );
          })
          .join('\n\n');
  download(
    new Blob([content], {
      type: format === 'json' ? 'application/json' : md ? 'text/markdown' : 'text/plain',
    }),
    chat.title + '.' + format,
  );
}
