import { el, notify } from '../ui.js';
import { action, heading, group, field, row, empty, readScoped, saveScoped } from './components.js';
import { models } from './registry.js';
export function projectsView(host, api) {
  const scope = api.scope(),
    projects = readScoped(scope, 'projects', []);
  let active = projects.find((p) => p.id === api.projectId()) || projects[0],
    chatId = null;
  function save(event) {
    if (scope !== api.scope()) return;
    if (event && active) {
      active.log.unshift({ time: new Date().toISOString(), text: event });
      active.log.length = Math.min(40, active.log.length);
    }
    saveScoped(scope, 'projects', projects);
  }
  function draw() {
    host.replaceChildren(
      heading('Проекты', 'Чаты, заметки и материалы проекта на этом устройстве.'),
    );
    const toolbar = el('div', 'ws-toolbar'),
      name = field('Название проекта', 'text');
    name.control.maxLength = 100;
    const form = el('form', 'ws-toolbar');
    form.append(
      name.wrap,
      action('Создать проект', 'plus', () => form.requestSubmit()),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!name.control.value.trim()) return name.control.focus();
      active = {
        id: crypto.randomUUID(),
        title: name.control.value.trim(),
        instructions: '',
        notes: '',
        model: 'auto',
        chats: [],
        log: [],
      };
      projects.unshift(active);
      save('Создан проект');
      draw();
    };
    host.append(form);
    if(api.owner())host.append(action('Проекты агента','branch',api.manageAgentProjects));
    if (!active) {
      host.append(
        empty('Проектов пока нет', 'Введите название, чтобы собрать первую рабочую область.'),
      );
      return;
    }
    const pick = field('Открытый проект', []);
    for (const p of projects) pick.control.add(new Option(p.title, p.id));
    pick.control.value = active.id;
    pick.control.onchange = () => {
      active = projects.find((p) => p.id === pick.control.value);
      chatId = null;
      draw();
    };
    toolbar.append(pick.wrap);
    const desk = el('div', 'project-desk'),
      left = group('Чат проекта'),
      center = group('Редактор'),
      right = group('Свойства и файлы');
    const toggle = action('Свойства', 'panel', () => {
      right.hidden = !right.hidden;
      desk.classList.toggle('no-properties', right.hidden);
    });
    const fullscreen = action('Во весь экран', 'grid', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else desk.requestFullscreen().catch(() => notify('Полный экран недоступен.'));
    });
    const split = field('Ширина чата', 'range', 32);
    split.control.min = 22;
    split.control.max = 48;
    split.control.oninput = () => desk.style.setProperty('--chat-col', split.control.value + '%');
    const minimize = action('Панель чата', 'chat', () => {
      left.hidden = !left.hidden;
      desk.classList.toggle('no-chat', left.hidden);
    });
    toolbar.append(minimize, toggle, split.wrap);
    desk.append(left, center, right);
    host.append(toolbar, desk);
    center.append(fullscreen);
    const chats = api.chats(),
      linked = chats.filter((c) => active.chats.includes(c.id));
    const pickChat = field('Привязать чат', []);
    pickChat.control.add(new Option('Выберите беседу', ''));
    for (const c of chats.filter((c) => !active.chats.includes(c.id)))
      pickChat.control.add(new Option(c.title, c.id));
    pickChat.control.onchange = () => {
      if (!pickChat.control.value) return;
      active.chats.push(pickChat.control.value);
      chatId = pickChat.control.value;
      save('Добавлен чат');
      draw();
    };
    left.append(pickChat.wrap);
    const selected = linked.find((c) => c.id === chatId) || linked[0];
    for (const c of linked)
      left.append(
        row(c.title, c === selected ? 'Выбран' : '', 'chat', async () => {
          await api.hydrate([c]);
          if (api.scope() === scope && host.isConnected) {
            chatId = c.id;
            draw();
          }
        }),
      );
    if (selected) {
      const messages = selected.messages || [];
      for (const m of messages.slice(-4))
        left.append(
          el('small', '', m.role === 'user' ? 'Вы' : 'Axion'),
          el('p', 'excerpt', m.content.slice(0, 320)),
        );
      left.append(action('Открыть беседу', 'arrow', () => api.openChat(selected.id)));
    }
    const notes = field('Заметки', 'textarea', active.notes);
    notes.control.rows = 8;
    const instructions = field('Инструкции проекта', 'textarea', active.instructions);
    instructions.control.rows = 3;
    const model = field('Предпочтительная модель', []);
    for (const m of models) model.control.add(new Option(m.name, m.id));
    model.control.value = active.model;
    center.append(
      notes.wrap,
      instructions.wrap,
      model.wrap,
      action('Сохранить', 'check', () => {
        active.notes = notes.control.value;
        active.instructions = instructions.control.value;
        active.model = model.control.value;
        save('Обновлены заметки и настройки');
        notify('Проект сохранён на устройстве.');
        draw();
      }),
    );
    right.append(el('p', '', active.title), el('small', '', linked.length + ' бесед'));
    for (const c of linked)
      for (const m of c.messages || [])
        for (const f of [...(m.attachments || []), ...(m.artifacts || [])])
          right.append(row(f.name, c.title, 'file', () => api.openChat(c.id)));
    right.append(el('h3', '', 'История действий'));
    for (const e of active.log.slice(0, 8))
      right.append(el('p', '', new Date(e.time).toLocaleDateString('ru') + ' · ' + e.text));
  }
  draw();
}
