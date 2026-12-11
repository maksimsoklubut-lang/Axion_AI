import { inTaskQueue, localExecutor } from './queue.js';
import { $, el, notify, download } from '../ui.js';
import { action, field } from '../workspace/components.js';
import { initial, budget, execute, resumable } from './runtime.js';
import { bytesOf, registry, fileName } from './tools.js';
import { TaskStore } from './store.js';
import { createProvider } from './provider.js';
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
const terminal = (s) => ['completed', 'failed', 'cancelled'].includes(s.status);
export function createPanel(api) {
  let row = null,
    scope = '',
    seq = 0,
    currentJob = null,
    staged = [],
    retryTimer;
  const host = $('agentPanel'),
    dialog = $('agentBudget');
  const store = () => new TaskStore(api.db(), api.owner(), api.life());
  function reset() {
    scope = '';
    row = null;
    seq++;
    currentJob = null;
    staged = [];
    $('agentAttached').textContent = '';
    clearTimeout(retryTimer);
    host.replaceChildren();
    host.hidden = true;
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
      if (n === seq && loaded.chat_id === chatId && api.chat()?.id === chatId) {
        row = loaded;
        paint();
      }
    } catch (e) {
      if (n === seq) {
        host.hidden = false;
        host.replaceChildren(
          el('p', '', e.message),
          action('Повторить', 'retry', () => loadTask(id, chatId)),
        );
      }
    }
  }
  function paint() {
    clearTimeout(retryTimer);
    host.replaceChildren();
    host.hidden = !row;
    if (!row) return;
    const s = row.state,
      here = Boolean(currentJob),
      idle = !here && !terminal(s),
      occupied = idle && s.until > Date.now();
    const status = el(
      'span',
      'agent-status',
      occupied
        ? 'Ожидание освобождения задачи'
        : !here && s.until
          ? 'Приостановлено'
          : labels[s.status],
    );
    status.setAttribute('role', 'status');
    const head = el('header', 'agent-head');
    head.append(el('strong', '', 'Axion Agent'), status);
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
    host.append(plan);
    if (s.issue) host.append(el('p', 'agent-error', s.issue));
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
      host.append(
        el('p', '', 'Подтвердите действие ' + p.tool),
        el('pre', 'agent-args', JSON.stringify(p.args, null, 2)),
      );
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
        () => api.resume(row, s.status === 'waiting_for_approval'),
      );
      b.disabled = occupied;
      buttons.append(b);
      const cancel = action('Отменить задачу', 'x', async () => {
        const mine = row,
          epoch = api.epoch();
        try {
          const st = store();
          await st.authorized();
          if (!resumable(mine.state)) return;
          await st.commit(mine, { ...mine.state, status: 'cancelled', pending: null, until: 0 });
          if (epoch === api.epoch() && mine === row) paint();
        } catch (e) {
          if (epoch === api.epoch()) notify(e.message);
        }
      });
      cancel.disabled = occupied;
      buttons.append(cancel);
      if (occupied) {
        const selected = row;
        retryTimer = setTimeout(
          () => loadTask(selected.id, selected.chat_id),
          Math.max(500, s.until - Date.now() + 100),
        );
      }
    }
    for (const [name, file] of Object.entries(s.files))
      buttons.append(
        action(name + ' · ' + file.size + ' Б', 'download', () =>
          download(
            new Blob([bytesOf(file)], {
              type: name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
            }),
            name,
          ),
        ),
      );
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
    host.append(buttons);
    const details = el('details', 'agent-log');
    details.append(
      el('summary', '', 'Журнал · ' + s.log.length + ' действий'),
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
        el('summary', '', (e.ok ? 'Выполнено' : 'Ошибка') + ' · ' + e.tool),
        el('pre', 'agent-args', JSON.stringify(e.result, null, 2)),
      );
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
  }
  function readLimits() {
    return budget($('agentProfile').value, $('agentIterations').value, {
      requests: $('limitRequests').value,
      tokens: $('limitTokens').value,
      timeMs: $('limitTime').value ? Number($('limitTime').value) * 1000 : undefined,
    });
  }
  function consent() {
    const profile = $('agentProfile'),
      count = $('agentIterations'),
      summary = $('agentLimits');
    const refresh = () => {
      count.disabled = profile.value !== 'custom';
      $('agentCustom').hidden = count.disabled;
      try {
        const l = readLimits();
        summary.textContent =
          l.requests +
          ' запросов · до ' +
          l.tokens +
          ' бюджетных токенов · ' +
          Math.round(l.timeMs / 60000) +
          ' мин';
      } catch {
        summary.textContent = 'Выберите допустимый лимит.';
      }
    };
    profile.onchange = count.oninput = $('agentCustom').oninput = refresh;
    refresh();
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((ok) =>
      dialog.addEventListener('close', () => ok(dialog.returnValue === 'start'), { once: true }),
    );
  }
  async function run({ job, goal, model, params, target, resume, approved, prepareChat }) {
    const st = store(),
      epoch = api.epoch(),
      alive = () => epoch === api.epoch() && !api.life().aborted;
    const executor = localExecutor();
    currentJob = job;
    try {
      await st.authorized();
      job.controller.signal.throwIfAborted();
      let memory = '';
      if (resume) {
        const fresh = await st.get(resume.id);
        if (!alive()) return;
        row = fresh;
        if (fresh.rev !== resume.rev)
          throw Error('Задача обновлена. Проверьте её текущий шаг перед продолжением.');
        if (fresh.state.model !== model)
          throw Error('Выберите исходную модель задачи: ' + fresh.state.model + '.');
      } else {
        if (!(await consent()) || !alive()) return;
        if (staged.length && api.mode() !== 'agent')
          throw Error('Для исходных файлов выберите режим Agent.');
        const limits = readLimits();
        const repo = $('agentRepo').value.trim();
        if (repo && !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d][\w.-]{0,99}$/i.test(repo))
          throw Error('Введите публичный репозиторий в формате owner/repo.');
        const previous = $('agentReuse').checked && row ? row.state : null;
        const state = initial(
          goal,
          limits,
          { research: $('agentResearch').checked, repo, memory: $('agentMemoryUse').checked },
          model,
          previous,
        );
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
  return { reset, restore, stage, run, manage };
}
