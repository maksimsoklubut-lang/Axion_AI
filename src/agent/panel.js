import { inTaskQueue, localExecutor } from './queue.js';
import { $, el, notify, download } from '../ui.js';
import { action } from '../workspace/components.js';
import {
  initial,
  execute,
  resumable,
  terminal,
  acceptsModel,
  needsAlternate,
} from './runtime.js?v=resume-3';
import { bytesOf, registry, fileName } from './tools.js';
import { taskOptions, readDefaults } from './preferences.js?v=resume-3';
import { TaskStore } from './store.js';
import { createProvider } from './provider.js?v=resume-3';
const labels = {
  planning: 'Планирование',
  running: 'Выполнение',
  tool_call: 'Инструмент',
  verifying: 'Проверка',
  waiting_for_approval: 'Нужно подтверждение',
  paused: 'Приостановлено',
  completed: 'Завершено',
  failed: 'Остановлено по ошибке',
  cancelled: 'Отменено',
};
const taskModel = (s) => s.nextModel || s.model;
const actions = {
  'project.list': 'Посмотреть файлы проекта',
  'project.create': 'Сохранить проект',
  'project.note': 'Записать заметку',
  'file.read': 'Прочитать файл',
  'file.write': 'Записать файл',
  'file.replace': 'Изменить файл',
  'file.search': 'Найти текст',
  'data.inspect': 'Проверить данные',
  'archive.zip': 'Создать архив',
  'web.search': 'Найти в Wikipedia',
  'web.read': 'Прочитать статью Wikipedia',
  'github.read': 'Прочитать на GitHub',
};
function actionLabel(call, repo) {
  const a = call.args;
  const target =
    call.tool === 'github.read'
      ? [repo, a.path].filter(Boolean).join('/')
      : a.path || a.title || a.query || a.name;
  return (actions[call.tool] || call.tool) + (target ? ' · ' + target : '');
}
function actionPreview(call) {
  const { args } = call;
  const preview = el('details', 'agent-inspect');
  const text = el('pre', 'agent-args');
  if (call.tool === 'file.replace') {
    text.append(
      el('span', 'agent-before', '− ' + args.find),
      '\n',
      el('span', 'agent-after', '+ ' + args.replacement),
    );
  } else if (call.tool === 'file.write' || call.tool === 'project.note') {
    text.textContent = args.text;
  } else if (call.tool === 'archive.zip' || call.tool === 'project.create') {
    text.textContent = (args.files || args.tasks).join('\n');
  } else return null;
  preview.append(
    el(
      'summary',
      '',
      call.tool === 'file.replace' ? 'Показать изменения' : 'Посмотреть содержимое',
    ),
    text,
  );
  return preview;
}
function fileButton(name, file) {
  return action(name + ' · ' + file.size + ' Б', 'download', () =>
    download(
      new Blob([bytesOf(file)], {
        type: name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
      }),
      name,
    ),
  );
}
export function createPanel(api) {
  let row = null,
    scope = '',
    saving = false,
    seq = 0,
    currentJob = null,
    staged = [],
    retryTimer;
  const host = $('agentPanel');
  const store = () => new TaskStore(api.db(), api.owner(), api.life());
  function reset() {
    scope = '';
    saving = false;
    row = null;
    seq++;
    currentJob = null;
    staged = [];
    $('agentAttached').textContent = '';
    clearTimeout(retryTimer);
    host.replaceChildren();
    host.hidden = true;
    $('messages').after(host);
    $('agentFiles').value = '';
    $('agentRepo').value = '';
    $('agentResearch').checked = false;
    $('agentMemoryUse').checked = false;
    $('agentMemory').value = '';
    $('agentTasks').replaceChildren();
  }
  function stage(list) {
    try {
      const unique = new Map(staged.map((f) => [f.name, f]));
      for (const f of list) {
        fileName(f.name);
        if (
          !/\.(?:txt|md|csv|json|js|ts|py|css|html|xml|yaml|yml)$/i.test(f.name) ||
          f.size > 40000
        )
          throw Error('Выберите текстовый файл до 40 КБ.');
        unique.set(f.name, f);
      }
      if (unique.size > 4) throw Error('До четырёх исходных файлов.');
      staged = [...unique.values()];
      $('agentAttached').textContent = staged.length
        ? staged.map((f) => f.name).join(' · ') + ' ×'
        : '';
    } catch (e) {
      notify(e.message);
    }
  }
  $('agentAttached').onclick = () => {
    staged = [];
    $('agentAttached').textContent = '';
  };
  async function restore(chat) {
    const key = api.owner() + '|' + (chat?.id || '');
    if (scope === key) return;
    scope = key;
    ++seq;
    row = null;
    paint();
    const marker = chat?.messages?.filter((m) => m.meta?.startsWith('Axion Agent · ')).at(-1);
    if (!api.owner() || !marker) return;
    return loadTask(marker.meta.slice('Axion Agent · '.length), chat.id);
  }
  async function loadTask(id, chatId) {
    const n = ++seq;
    try {
      const loaded = await store().get(id);
      if (n === seq && api.chat()?.id === chatId) {
        if (loaded.chat_id !== chatId || loaded.owner !== api.owner())
          throw Error('Эта задача относится к другому чату.');
        row = loaded;
        paint();
        if (
          !terminal(loaded.state) &&
          !['local', 'auto'].includes(taskModel(loaded.state)) &&
          !api.service().cloudLive()
        )
          void api.service().refreshCloud(false, true);
      }
    } catch (e) {
      if (n === seq) {
        if (row) return notify(e.message);
        host.hidden = false;
        host.replaceChildren(
          el('p', '', e.message),
          action('Повторить', 'retry', () => loadTask(id, chatId)),
        );
      }
    }
  }
  async function openTask(id) {
    if (api.locked() || !api.owner() || !api.chat()) return;
    await loadTask(id, api.chat().id);
    if (row?.id === id) api.scroll();
  }
  function place() {
    if (row && host.isConnected && host.previousElementSibling?.dataset.agentOpen === row.id)
      return;
    const marker = Array.from($('messages').querySelectorAll('[data-agent-open]')).find(
      (button) => button.dataset.agentOpen === row?.id,
    );
    if (marker) {
      if (marker.nextElementSibling !== host) marker.after(host);
    } else if (host.previousElementSibling !== $('messages')) {
      $('messages').after(host);
    }
  }
  async function updateIdle(task, change) {
    if (task !== row || !resumable(task.state)) return;
    const job = api.begin('agent-edit');
    if (!job) return;
    const st = store(),
      epoch = api.epoch();
    ++seq;
    saving = true;
    paint();
    try {
      await st.authorized();
      if (epoch !== api.epoch() || task !== row) return;
      await st.commit(task, { ...task.state, ...change });
    } catch (error) {
      if (epoch === api.epoch() && task === row) {
        notify(error.message);
        await loadTask(task.id, task.chat_id);
      }
    } finally {
      if (epoch === api.epoch()) {
        saving = false;
        api.finish(job);
        paint();
      }
    }
  }
  function chooseModel() {
    if (api.locked() || !row || !api.owner()) return;
    const task = row,
      service = api.service();
    if (!service.cloudLive()) void service.refreshCloud(false, true);
    const routeFor = (id) => (acceptsModel(task.state, id) ? service.agentTarget(id) : null);
    api.explore({
      catalogue: () => service.cloudLive() || service.chatTarget(),
      diagnostic: () => service.cloudDiagnostic() || 'Облачные модели недоступны.',
      routeFor,
      model: taskModel(task.state),
      choose(id) {
        if (api.locked() || task !== row || !routeFor(id)) return false;
        if (id !== taskModel(task.state)) void updateIdle(task, { nextModel: id });
        return true;
      },
    });
  }
  function availableModel() {
    const model = taskModel(row.state);
    return acceptsModel(row.state, model) && api.service().agentTarget(model) ? model : null;
  }
  function paint() {
    clearTimeout(retryTimer);
    const detailsOpen = host.dataset.task === row?.id && host.querySelector('.agent-log')?.open;
    const wasFocused = host.contains(document.activeElement)
      ? document.activeElement.getAttribute('aria-label')
      : null;
    host.replaceChildren();
    host.hidden = !row;
    place();
    if (!row) return;
    const s = row.state,
      here = Boolean(currentJob),
      idle = !here && !terminal(s),
      occupied = idle && s.until > Date.now();
    const chosen = availableModel();
    host.dataset.task = row.id;
    host.dataset.model = chosen || '';
    const details = el('details', 'agent-log');
    details.open = Boolean(detailsOpen);
    details.append(el('summary', '', 'Подробнее о задаче'));
    const status = el(
      'span',
      'agent-status',
      saving
        ? 'Сохранение…'
        : occupied
          ? 'Ожидание освобождения задачи'
          : needsAlternate(s)
            ? chosen
              ? 'Можно продолжить'
              : 'Нужна другая модель'
            : !here && s.until
              ? 'Приостановлено'
              : labels[s.status],
    );
    status.setAttribute('role', 'status');
    const head = el('header', 'agent-head');
    head.append(status);
    host.append(head);
    const plan = el('ol', 'agent-plan');
    s.plan.forEach((v, i) => {
      const li = el('li', '', v);
      const done = s.log.some((e) => e.ok && e.label === v) || s.status === 'completed';
      li.dataset.done = String(done);
      if (done) li.append(el('small', '', ' · выполнено'));
      if (s.pending?.step === i + 1) li.setAttribute('aria-current', 'step');
      plan.append(li);
    });
    if (s.plan.length) details.append(plan);
    if (
      !terminal(s) &&
      s.status !== 'waiting_for_approval' &&
      s.pending?.step &&
      s.plan[s.pending.step - 1]
    )
      host.append(el('p', 'agent-step', s.plan[s.pending.step - 1]));
    if (needsAlternate(s)) {
      host.append(
        el(
          'p',
          'agent-step',
          'Модель ' +
            api.modelLabel(s.model) +
            ' трижды вернула некорректный ответ. Выполненные шаги сохранены.',
        ),
      );
    } else if (s.issue) host.append(el('p', 'agent-error', s.issue));
    if (idle && !saving && !occupied && !chosen && !needsAlternate(s))
      host.append(
        el(
          'p',
          'agent-unavailable',
          'Модель ' +
            api.modelLabel(taskModel(s)) +
            ' сейчас недоступна. Выберите другую для продолжения.',
        ),
      );
    if (
      s.status === 'completed' &&
      s.summary &&
      !api
        .chat()
        ?.messages?.some(
          (m) => m.meta === 'Axion Agent · ' + row.id && m.content?.startsWith(s.summary),
        )
    )
      host.append(el('p', '', s.summary));

    if (s.status === 'waiting_for_approval' && s.pending) {
      const p = s.pending;
      host.append(el('p', 'agent-step', actionLabel(p, s.permissions.repo)));
      const preview = actionPreview(p);
      if (preview) host.append(preview);
      details.append(el('pre', 'agent-args', JSON.stringify(p.args, null, 2)));
    }
    const buttons = el('div', 'agent-actions');
    if (here)
      buttons.append(
        action('Пауза', 'panel', () => currentJob.controller.abort('pause')),
        action('Отменить', 'x', () => currentJob.controller.abort('cancel')),
      );
    else if (idle) {
      const b = action(
        s.status === 'waiting_for_approval' ? 'Подтвердить действие' : 'Продолжить',
        'arrow',
        () => api.resume(row, s.status === 'waiting_for_approval', chosen),
      );
      b.disabled = saving || occupied || !chosen;
      b.classList.add('agent-continue');
      if (chosen || occupied || saving) buttons.append(b);
      const picker = action(
        chosen ? api.modelLabel(chosen) : 'Выбрать модель',
        'down',
        chooseModel,
      );
      picker.classList.add('agent-model');
      picker.disabled = saving || occupied;
      if (!chosen) picker.classList.add('agent-pick-required');
      picker.title = 'Сменить модель для продолжения';
      picker.setAttribute('aria-label', picker.title);
      buttons.append(picker);
      const cancel = action('Отменить задачу', 'x', () =>
        updateIdle(row, {
          status: 'cancelled',
          pending: null,
          nextModel: null,
          until: 0,
          issue: '',
        }),
      );
      cancel.disabled = saving || occupied;
      buttons.append(cancel);
      if (occupied) {
        const selected = row;
        retryTimer = setTimeout(
          () => loadTask(selected.id, selected.chat_id),
          Math.max(500, s.until - Date.now() + 100),
        );
      }
    }
    const outputs = el('div', 'agent-files');
    for (const [name, file] of Object.entries(s.files))
      (s.outputs.includes(name) ? outputs : details).append(fileButton(name, file));
    if (
      s.status === 'completed' &&
      s.permissions.repo &&
      window.AXION_CONFIG?.agentGithubEnabled === true
    ) {
      const publish = action('Подготовить Pull Request', 'branch', async () => {
        const mine = row,
          epoch = api.epoch();
        publish.disabled = true;
        try {
          const { publishResults } = await import('./github.js');
          if (epoch !== api.epoch()) return;
          const link = await publishResults(api.db(), mine, api.owner(), api.life());
          if (link && epoch === api.epoch()) {
            const a = el('a', '', 'Открыть Pull Request');
            a.href = link;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            buttons.append(a);
          }
        } catch (e) {
          if (epoch === api.epoch()) notify(e.message);
        } finally {
          publish.disabled = false;
        }
      });
      buttons.append(publish);
    }
    if (buttons.childElementCount) host.append(buttons);
    if (outputs.childElementCount) host.append(outputs);
    for (const h of s.modelHistory || [])
      details.append(el('p', '', api.modelLabel(h.from) + ' → ' + api.modelLabel(h.to)));
    details.append(
      el(
        'p',
        '',
        'Запросы ' +
          s.usage.requests +
          ' / ' +
          s.limits.requests +
          ' · Резерв бюджета ' +
          s.usage.reserved +
          ' / ' +
          s.limits.tokens +
          (s.usage.measured ? ' · Токены по данным API: ' + s.usage.reported : '') +
          (s.actualModel ? ' · ' + s.actualModel : ''),
      ),
    );
    for (const e of s.log) {
      const line = el('details');
      line.append(
        el('summary', '', (e.ok ? 'Выполнено' : 'Ошибка') + ' · ' + (actions[e.tool] || e.tool)),
      );
      if (e.model) line.append(el('small', '', api.modelLabel(e.model)));
      line.addEventListener('toggle', () => {
        if (line.open && !line.querySelector('pre'))
          line.append(el('pre', 'agent-args', JSON.stringify(e.result, null, 2)));
      });
      details.append(line);
    }
    for (const source of s.sources) {
      try {
        const url = new URL(source.url);
        if (url.origin !== 'https://en.wikipedia.org') continue;
        const a = el('a', '', source.title);
        a.href = url.href;
        a.target = '_blank';
        a.rel = 'noreferrer noopener';
        details.append(a);
      } catch {}
    }
    host.append(details);
    if (wasFocused)
      Array.from(host.querySelectorAll('button:not(:disabled)'))
        .find((b) => b.getAttribute('aria-label') === wasFocused)
        ?.focus({ preventScroll: true });
  }
  async function run({ job, goal, model, params, target, resume, approved, prepareChat }) {
    const st = store(),
      epoch = api.epoch(),
      alive = () => epoch === api.epoch() && !api.life().aborted;
    const executor = localExecutor();
    ++seq;
    currentJob = job;
    try {
      await st.authorized();
      job.controller.signal.throwIfAborted();
      let memory = '';
      if (resume) {
        const fresh = await st.get(resume.id);
        if (!alive()) return;
        if (fresh.chat_id !== api.chat()?.id || fresh.owner !== api.owner())
          throw Error('Задача недоступна в этом чате.');
        row = fresh;
        if (fresh.rev !== resume.rev)
          throw Error('Задача обновлена. Проверьте её текущий шаг перед продолжением.');
      } else {
        if (staged.length && api.mode() !== 'agent')
          throw Error('Для исходных файлов выберите режим Agent.');
        const { limits, permissions, reuse } = taskOptions(readDefaults(api.owner()));
        const previous = reuse && row && row.chat_id === api.chat()?.id ? row.state : null;
        const state = initial(goal, limits, permissions, model, previous);
        for (const f of staged) {
          const content = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
          await registry.get('file.write').handler(state, { path: f.name, text: content });
        }
        state.required = state.required.filter((name) => !staged.some((f) => f.name === name));
        job.controller.signal.throwIfAborted();
        const chat = api.chatId();
        const created = await st.create(chat, state);
        if (!alive()) return;
        await prepareChat(chat, created);
        if (!alive()) return;
        scope = api.owner() + '|' + chat;
        seq++;
        row = created;
        staged = [];
        $('agentAttached').textContent = '';
      }
      if (row.state.permissions.memory) memory = await st.memory();
      if (!alive()) return;
      paint();
      api.scroll();
      const mine = row;
      const state = await inTaskQueue(mine.id, job.controller.signal, () =>
        execute({
          runTool: executor.run,
          row: mine,
          model,
          store: st,
          provider: createProvider(
            api.service(),
            target,
            { ...params, chat_id: mine.chat_id },
            model,
          ),
          memory,
          signal: job.controller.signal,
          approved,
          onUpdate: () => {
            if (alive() && row === mine) paint();
          },
        }),
      );
      if (alive() && state.status === 'completed') await api.completed(mine, job);
    } finally {
      executor.close();
      if (alive()) {
        currentJob = null;
        paint();
      }
    }
  }
  async function manage(projectsOnly = false) {
    const elDialog = $('agentManage'),
      list = $('agentTasks'),
      note = $('agentMemory'),
      mine = api.epoch();
    if (!api.owner()) return notify('Войдите для управления задачами.');
    const st = store();
    elDialog.showModal();
    list.replaceChildren();
    note.value = '';
    try {
      await st.authorized();
      const [tasks, mem] = await Promise.all([st.list(null, projectsOnly), st.memory()]);
      if (api.epoch() !== mine || !elDialog.open) return;
      note.value = mem;
      for (const t of tasks) {
        const line = el('div', 'agent-actions');
        line.append(
          action(t.title, 'chat', async () => {
            elDialog.close();
            await api.open(t.chat_id);
            if (mine !== api.epoch()) return;
            await loadTask(t.id, t.chat_id);
            if (mine === api.epoch()) {
              api.scroll();
            }
          }),
          action('Удалить', 'x', async () => {
            if (!confirm('Удалить задачу и её файлы?')) return;
            try {
              const r = await st.get(t.id);
              if (r.state.until > Date.now()) throw Error('Сначала приостановите задачу.');
              await st.remove(r);
              line.remove();
              if (row?.id === t.id) {
                row = null;
                paint();
              }
            } catch (e) {
              notify(e.message);
            }
          }),
        );
        list.append(line);
      }
      if (!tasks.length) list.append(el('p', '', 'Сохранённых задач пока нет.'));
      $('agentSaveMemory').onclick = async () => {
        try {
          await st.setMemory(note.value.trim());
          if (mine === api.epoch()) notify('Память обновлена.');
        } catch (e) {
          if (mine === api.epoch()) notify(e.message);
        }
      };
    } catch (e) {
      if (mine === api.epoch()) list.append(el('p', '', e.message));
    }
  }
  function modelChanged() {
    if (
      row &&
      !currentJob &&
      !terminal(row.state) &&
      host.dataset.model !== (availableModel() || '')
    )
      paint();
  }
  return { reset, restore, stage, run, manage, modelChanged, openTask, place };
}
