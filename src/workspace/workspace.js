import { $, el, icon, button, preference, setPreference, notify } from '../ui.js';
import { closeMobileSide } from '../shell.js';
import { sections, toolsList, modelName } from './registry.js?v=agent-1';
import { action, heading, row, empty, readScoped } from './components.js';

const loaders = {
  projects: () => import('./projects.js').then((m) => m.projectsView),
  studio: () => import('./labs.js?v=agent-1').then((m) => m.studioView),
  agents: () => import('./labs.js?v=agent-1').then((m) => m.agentsView),
  research: () => import('./labs.js?v=agent-1').then((m) => m.researchView),
  library: () => import('./collections.js').then((m) => m.libraryView),
  files: () => import('./collections.js').then((m) => m.filesView),
  analytics: () => import('./collections.js').then((m) => m.analyticsView),
  community: () => import('./community.js?v=3-models').then(m=>m.communityView),
};
export function mountWorkspace(api) {
  const nav = $('workspaceNav'),
    page = $('modulePage'),
    layout = $('layout');
  let section = 'home',
    revision = 0,
    lastEpoch = -1,
    projectId = null;
  const simple=()=>document.documentElement.dataset.interface!=='advanced';
  const basic=new Set(['home','chats','community','research','agents']);
  function syncMode(){
    const advanced=!simple();
    document.documentElement.dataset.interface=advanced?'advanced':'simple';
    $('interfaceMode').setAttribute('aria-pressed',String(advanced));
    const modeSetting=$('ws-interface');if(modeSetting)modeSetting.value=advanced?'advanced':'simple';
    $('interfaceMode').querySelector('span').textContent=advanced?'Простой режим':'Расширенный режим';
    for(const b of nav.querySelectorAll('[data-route]'))b.hidden=!advanced&&!basic.has(b.dataset.route)&&b.dataset.route!==section;
  }
  $('interfaceMode').onclick=()=>{
    if(api.locked())return;
    const value=simple()?'advanced':'simple';
    setPreference('interface',value);document.documentElement.dataset.interface=value;
    syncMode();draw();
  };
  const resolve = () => sections.find(([key]) => location.hash === '#/' + key)?.[0];
  const setHash = (key) =>
    history.replaceState(null, '', location.pathname + location.search + '#/' + key);
  const extended = {
    ...api,
    projectId: () => projectId,
    async explore() {
      const epoch = api.epoch();
      try {
        const { showExplorer } = await import('./explorer.js?v=agent-1');
        if (api.epoch() === epoch && !$('explorer').open) showExplorer(api);
      } catch {
        notify('Не удалось загрузить список моделей.');
      }
    },
    openChat(id) {
      if (api.locked()) return;
      go('chats');
      api.selectChat(id);
    },
    compose(text, mode) {
      if (api.locked()) return;
      go('home');
      api.newChat();
      $('prompt').value = text;
      if(mode&&api.route()?.provider==='gemini'&&api.route()?.webSearch){$('cloudSearch').value=mode;$('cloudSearch').dispatchEvent(new Event('change'));}
      if (mode && api.route()?.provider !== 'gemini') {
        $('search').value = mode;
        $('search').dispatchEvent(new Event('change'));
      }
      $('prompt').dispatchEvent(new Event('input'));
      $('prompt').focus();
    },
  };
  function home() {
    $('welcomeGreeting').textContent = api.name()
      ? 'Здравствуйте, ' + api.name().split(/\s/)[0]
      : 'Добро пожаловать';
    if(simple())$('welcomeGreeting').textContent='Чем могу помочь?';
    $('welcomeHint').textContent=simple()?(api.owner()?'Задайте вопрос или начните новый диалог.':'Напишите вопрос. Для ответа потребуется аккаунт.'):'С чего начнём сегодня?';
    $('today').textContent = new Intl.DateTimeFormat('ru', {
      day: 'numeric',
      month: 'long',
      weekday: 'long',
    }).format(new Date());
    const recent = $('recentChats'),
      projects = $('recentProjects');
    recent.replaceChildren();
    projects.replaceChildren();
    for (const c of api.chats().slice(0, 3))
      recent.append(row(c.title, '', 'chat', () => extended.openChat(c.id)));
    if (!recent.children.length)
      recent.append(row('Пока нет бесед', 'Первый диалог появится здесь', 'chat'));
    const entries = readScoped(api.scope(), 'projects', []).slice(0, 3);
    for (const p of entries)
      projects.append(
        row(p.title, p.chats.length + ' бесед', 'archive', () => {
          projectId = p.id;
          go('projects');
        }),
      );
    if (!entries.length)
      projects.append(
        row('Создать проект', 'Собрать чаты и материалы', 'plus', () => go('projects')),
      );
    for (const [key, selector] of [
      ['homeStatus', '#routeStatus'],
      ['homeTools', '.starters'],
      ['homeRecent', '#recentChatSection'],
      ['homeProjects', '#recentProjectSection'],
    ])
      document.querySelector(selector).hidden = preference(key, 'true') === 'false';
  }
  async function draw() {
    const seq = ++revision,
      chat = section === 'chats' && !!api.current()?.messages?.length,
      homeScreen = section === 'home';
    const meta = sections.find(([key]) => key === section);
    layout.dataset.section = section;
    syncMode();
    nav
      .querySelectorAll('button')
      .forEach((b) =>
        b.setAttribute('aria-current', b.dataset.route === section ? 'page' : 'false'),
      );
    $('thread').hidden = !(homeScreen || chat);
    $('threadComposer').hidden = !chat;
    page.hidden = homeScreen || chat;
    $('chatActions').hidden = !chat;
    $('welcome').hidden = !homeScreen;
    $('messages').hidden = !chat;
    $('crumb').textContent = chat ? api.current().title : meta[1];
    page.replaceChildren();
    if (homeScreen) {
      home();
      return;
    }
    if (chat) return;
    const content = el('div', 'module-inner');
    page.append(content);
    if (section === 'chats') {
      content.append(
        heading('Чаты', 'Откройте беседу или начните новую.'),
        action('Новый чат', 'plus', () => extended.compose('')),
        action('Поиск чатов', 'search', api.find),
      );
      if (!api.chats().length)
        content.append(empty('История пока пуста', 'Начните диалог на главной странице.', 'chat'));
      let end = 0;
      const more = action('Ещё беседы', 'down', append);
      function append() {
        more.remove();
        const next = api.chats().slice(end, end + 60);
        end += next.length;
        for (const c of next)
          content.append(
            row(
              c.title,
              c.updated_at ? new Date(c.updated_at).toLocaleDateString('ru') : '',
              'chat',
              () => extended.openChat(c.id),
            ),
          );
        if (end < api.chats().length) content.append(more);
      }
      append();
      return;
    }
    try {
      const view = await loaders[section]();
      if (seq === revision) view(content, extended);
    } catch {
      if (seq === revision)
        content.append(empty('Не удалось открыть раздел', 'Повторите переход.', 'info'));
    }
  }
  function go(key, fromHistory = false) {
    if (!sections.some(([id]) => id === key)) return;
    if (api.locked()) {
      if (fromHistory) setHash(section);
      return;
    }
    if (key !== section) page.scrollTop = 0;
    if (key !== section && !fromHistory) history.pushState(null, '', '#/' + key);
    section = key;
    if (key === 'home' && api.current()) api.newChat();
    closeMobileSide();
    draw();
  }
  for (const [id, title, glyph] of sections) {
    const b = action(title, glyph, () => go(id), 'nav-row');
    b.dataset.route = id;
    nav.append(b);
  }
  window.addEventListener('hashchange', () => go(resolve() || 'home', true));
  $('exploreModels').onclick = extended.explore;
  $('composerModel').onclick = extended.explore;
  $('toolsButton').onclick = () => {
    const list = $('toolsList');
    list.replaceChildren();
    const local = api.route() && api.route().provider !== 'gemini' && !!api.owner();
    for (const [id, title, glyph, kind] of toolsList) {
      const cloudSearch=kind==='local'&&['search','deep'].includes(id)&&api.route()?.webSearch;
      const available = kind === 'local' && (local||cloudSearch),
        link = loaders[kind];
      const b = row(
        title,
        kind === 'local'
          ? available
            ? cloudSearch?'Brave Search API':'Доступно в Kaggle'
            : 'Требуется подключение к Kaggle'
          : kind === 'projects'
            ? 'На этом устройстве'
            : 'В разработке',
        glyph,
        () => {
          $('toolDialog').close();
          if (kind === 'local') {
            if (id === 'document') $('attach').click();
            else {
              const input=$(cloudSearch?'cloudSearch':'search');input.value=id==='deep'?'deep':'on';input.dispatchEvent(new Event('change'));
              $('prompt').focus();
            }
          } else if (link) go(kind);
        },
      );
      b.disabled = !available && !link;
      list.append(b);
    }
    $('toolDialog').showModal();
  };
  $('jumpLatest').onclick = () => {
    $('thread').scrollTop = $('thread').scrollHeight;
  };
  $('conversationSearch').onclick = () => {
    const dialog = $('chatFind'),
      input = $('chatQuery');
    input.value = '';
    $('chatMatches').replaceChildren();
    dialog.showModal();
    input.focus();
  };
  $('chatQuery').oninput = () => {
    const q = $('chatQuery').value.trim().toLowerCase(),
      list = $('chatMatches');
    list.replaceChildren();
    if (!q) return;
    const messages = api.current()?.messages || [];
    let count = 0;
    for (const [i, m] of messages.entries()) {
      const pos = m.content.toLowerCase().indexOf(q);
      if (pos === -1) continue;
      list.append(
        row(
          m.content.slice(Math.max(0, pos - 35), pos + 85),
          m.role === 'user' ? 'Вы' : 'Axion',
          'search',
          () => {
            $('chatFind').close();
            api.reveal(i);
          },
        ),
      );
      if (++count === 80) break;
    }
    if (!count) list.append(el('p', '', 'Совпадений нет.'));
  };
  $('chatExport').onchange = async () => {
    const format = $('chatExport').value;
    $('chatExport').value = '';
    const chat = api.current(),
      mine = api.epoch();
    const { exportConversation } = await import('./collections.js');
    if (mine === api.epoch() && chat) exportConversation(chat, format);
  };
  async function loadPreferences() {
    try {
      const { initPreferences } = await import('./preferences.js?v=agent-1');
      initPreferences(extended, () => {
        syncMode();if (section === 'home') home();
      });
    } catch {
      $('prefs').addEventListener('workspace-settings', loadPreferences, { once: true });
      notify('Не удалось загрузить дополнительные настройки.');
    }
  }
  $('prefs').addEventListener('workspace-settings', loadPreferences, { once: true });
  const handle = $('sideSize');
  function size(w) {
    const px = Math.max(202, Math.min(340, w));
    document.documentElement.style.setProperty('--side-width', px + 'px');
    handle.setAttribute('aria-valuenow', px);
    return px;
  }
  size(Number(preference('sideWidth', '236')) || 236);
  handle.onpointerdown = (e) => {
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = (e) => {
    if (handle.hasPointerCapture(e.pointerId)) size(e.clientX);
  };
  handle.onpointerup = (e) => {
    if (handle.hasPointerCapture(e.pointerId)) {
      handle.releasePointerCapture(e.pointerId);
      setPreference('sideWidth', size(e.clientX));
    }
  };
  handle.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      setPreference(
        'sideWidth',
        size(Number(handle.getAttribute('aria-valuenow')) + (e.key === 'ArrowLeft' ? -8 : 8)),
      );
    }
  };
  section = resolve() || 'home';
  return {
    render() {
      const reset = api.epoch() !== lastEpoch;
      if (reset) {
        lastEpoch = api.epoch();
        projectId = null;
        $('chatMatches').replaceChildren();
        $('modelList').replaceChildren();
        $('toolsList').replaceChildren();
        $('chatQuery').value = '';
      }
      if (section === 'home' && api.current()?.messages?.length) {
        section = 'chats';
        setHash(section);
      }
      draw();
    },
    conversation() {
      section = 'chats';
      setHash(section);
    },
    blank() {
      section = 'home';
      setHash(section);
    },
    status() {
      const route = api.route();
      $('localStatus').textContent = api.localState();
      $('cloudStatus').textContent =
        route?.provider === 'gemini'
          ? 'Доступно'
          : api.local()
            ? 'Резерв'
            : api.owner()
              ? 'Нет подтверждения'
              : 'Требуется вход';
      $('composerModelName').textContent = api.model()==='auto'&&simple()?'Авто':modelName(api.model(), route) || 'Auto';
    $('interfaceMode').disabled=api.locked();
      $('composerModel').disabled = api.locked();
      $('toolsButton').disabled = api.locked();
    },
    get section() {
      return section;
    },
  };
}
