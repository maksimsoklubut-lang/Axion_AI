import {modeFor} from './src/agent/modes.js';
import { createGuestReminder } from './src/guest-reminder.js?v=1';
import { authModes,validPassword,authMessage,callbackURL } from './src/email-auth.js?v=1';
import { saveGuestDraft, takeGuestDraft, clearGuestDraft, composerCanSubmit } from './src/guest-draft.js?v=1';
import { mountWorkspace } from './src/workspace/workspace.js?v=agent-handoff';
import { keySourceName, failureText, keyProvider, routeKeySource } from './src/openrouter-status.js?v=5';
import { modelName, isGuestGemma,GUEST_GEMMA_IDS,canSelect, cloudRequestModel, outputCap, supportsThinking, isAdvancedGoogle, thinkingModes, normalizeThinking, THINKING_LABELS } from './src/workspace/registry.js?v=router-clean-1';
import { recordUsage } from './src/workspace/telemetry.js';
import { $, el, icon, button, copy, download, notify, sizeLabel, closeDialog } from './src/ui.js';
import {
  CHAT_TABLE,
  newId,
  makeChat,
  readGuest,
  writeGuest,
  readOrganization,
  writeOrganization,
  importedChats,
  fetchChats,
  hydrateChats,
  persistChat,
  requestMessages,
  safeLink,
  sameTarget,
} from './src/data.js';
import { Backend } from './src/service.js?v=agent-resume-3';
import { messageNode, clearPreview } from './src/messages.js?v=agent-handoff';
import {
  installShell,
  fitPrompt,
  settings,
  historyList,
  decision,
  closeMobileSide,
} from './src/shell.js';

let db,
  service,
  session = null,
  epoch = 0,
  accountLife = new AbortController();
let chats = [],
  active = null,
  org = new Map(),
  archive = false,
  files = [],
  drafts = new Map();
let busy = null,
  loading = true,
  conflict = false,
  oauthBusy = false,
  initialized = false;
let visibleMessages = 48,
  visibleChats = 80,
  following = true,
  scrollFrame = 0,
  guestVersion = null;
const previews = new Map();
let emailBusy=false,authMode='signin';
const guestReminder=createGuestReminder({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)});
const owner = () => session?.user.id || null;
const current = () => chats.find((c) => c.id === active);
const locked = () => !!busy || loading || oauthBusy || emailBusy;
const live = () => service?.live();
let workspace,
  selectedModel = 'auto';
const routeTarget = () => service?.chatTarget();
const chatTarget = () => (canSelect(selectedModel, routeTarget()) ? routeTarget() : null);
const ready = () => !!chatTarget() && (!!owner() || (chatTarget()?.guest===true&&isGuestGemma(selectedModel))) && !conflict;
const localReady = () => ready() && chatTarget()?.provider !== 'gemini';
let agentPanel, agentPromise;
const agentCloudConsent = new Set();
function agentModel(target, selection = selectedModel) {
  if (!target) return null;
  if (target.provider !== 'gemini') return 'local';
  return target.models?.length === 1 ? target.models[0] : target.modelSelection ? selection : 'auto';
}
let cloudConsentEpoch = -1, guestConsentEpoch=-1;
let thinkingScope='', thinkingChoice=new Map();
function validJob(job) {
  return busy === job && epoch === job.epoch;
}
function begin(kind) {
  if (locked()) return null;
  busy = { kind, epoch, controller: new AbortController() };
  controls();
  return busy;
}
function finish(job) {
  if (validJob(job)) {
    busy = null;
    controls();
  }
}
function errorNotice(e) {
  notify(
    e instanceof TypeError
      ? 'Не удалось подключиться. Проверьте сеть и повторите попытку.'
      : e.message || 'Не удалось выполнить действие.',
  );
}
function advisory() {
  const foot = $('foot');
  foot.replaceChildren();
  if (!owner()) {
    const login = button('Войти через Google', null, 'text-link');
    login.textContent = 'Войдите';
    login.onclick = () => showSignup();
    if(routeTarget()?.guest)foot.append('Gemma 4 без регистрации · история в браузере · ',login,' для остальных моделей');
    else {
      foot.append(service?.guestDiagnostic?.() || 'Подключение к гостевой Gemma…');
      const retry=button('Проверить подключение',null,'text-link');retry.textContent='Повторить';retry.disabled=locked()||!service;retry.onclick=()=>void service?.refreshGuest(true);
      foot.append(' · ',retry,' · ',login,' для остальных моделей');
    }
  } else
    foot.textContent = conflict
      ? 'Сохранение приостановлено · проверьте синхронизацию'
      : chatTarget()?.provider === 'gemini'
        ? 'Облачный текстовый режим · контекст передаётся выбранному провайдеру'
        : !live()
          ? 'Сервер недоступен · история доступна'
          : 'Проверяйте важную информацию';
  const route=routeTarget();
  if(owner() && !conflict && route?.provider==='gemini' && routeKeySource(selectedModel,route) && chatTarget()) {
    const failure=service?.openrouterFailure?.(selectedModel,route);
    foot.textContent=(keyProvider(selectedModel)==='google'?'Google AI Studio':'OpenRouter')+' · '+keySourceName(routeKeySource(selectedModel,route))+' Key · '+(failure?failureText(failure):'Квота не проверена');
    if(failure){
      const choose=button('Другая модель',null,'text-link');
      choose.textContent='Другая модель';choose.onclick=()=>$('composerModel').click();
      foot.append(' ',choose);
    }
  }
  if (owner() && !conflict && routeTarget() && !chatTarget()) {
    foot.textContent = 'Выбранная модель недоступна на текущем сервере.';
    const choose = button('Выбрать модель', null, 'text-link');
    choose.textContent = 'Выбрать модель';
    choose.onclick = () => $('composerModel').click();
    foot.append(' ', choose);
  } else if (owner() && !live() && !chatTarget() && !conflict) {
    const diagnosis = service?.cloudDiagnostic?.();
    if (diagnosis) foot.textContent = diagnosis;
    const retry = button('Проверить подключение', null, 'text-link');
    retry.textContent = 'Повторить проверку';
    retry.disabled = !!busy || !service;
    retry.onclick = () => {
      void service?.poll(true);
    };
    foot.append(' · ', retry);
  }
}
function controls() {
  const blocked = locked(),
    generating = busy?.kind === 'generation';
  $('newChat').disabled = $('findChat').disabled = $('archived').disabled = blocked;
  $('chats').inert = blocked;
  $('messages')
    .querySelectorAll('.message-actions')
    .forEach((n) => (n.inert = blocked));
  $('send').disabled = !composerCanSubmit({locked:blocked,owner:owner(),ready:ready(),text:$('prompt').value,attachments:files.length});
  $('send').title = !owner()
    ? 'Отправить в Gemma 4'
    : conflict
      ? 'Сначала восстановите синхронизацию истории'
      : !chatTarget()
        ? service?.cloudDiagnostic?.() || 'Нет доступной модели'
        : 'Отправить';
  $('send').hidden = generating;
  $('stop').hidden = !generating;
  $('stop').disabled = !!busy?.controller.signal.aborted;
  const selectedMode=$('workMode'), guest=!owner();
  const canThink=supportsThinking(selectedModel,routeTarget());
  selectedMode.querySelector('[value=think]').disabled=guest||!canThink;
  for(const name of ['auto','agent'])selectedMode.querySelector('[value='+name+']').disabled=guest;
  if(guest||selectedMode.value==='think'&&!canThink)selectedMode.value='chat';
  selectedMode.disabled=blocked||guest;document.documentElement.dataset.workMode=selectedMode.value;
  $('attach').disabled = blocked || (selectedMode.value==='agent'?!owner():!localReady());
  const cloud = routeTarget()?.provider === 'gemini';
  const route=routeTarget();
  const thinkingModel=cloud?(route?.models?.length===1?route.models[0]:selectedModel):'local';
  const modes=thinkingModes(thinkingModel,route);
  const scope=String(owner()||'guest')+'|'+(cloud?'cloud':'local')+'|'+thinkingModel;
  $('prefSearch').disabled = $('profile').disabled = $('verify').disabled = cloud;
  const thinking=$('thinking');
  if(thinkingScope!==scope) {
    thinkingScope=scope;
    const initial=thinkingChoice.get(scope) || (cloud?'auto':thinking.value||'medium');
    thinkingChoice.set(scope,normalizeThinking(thinkingModel,route,initial));
  }
  const value=normalizeThinking(thinkingModel,route,thinkingChoice.get(scope));
  thinkingChoice.set(scope,value);
  for(const id of ['thinking','prefThinking']) {
    const input=$(id);
    if(Array.from(input.options).map(o=>o.value).join('|')!==modes.join('|')) {
      input.replaceChildren(...modes.map(mode=>{const option=el('option','',THINKING_LABELS[mode]);option.value=mode;return option;}));
    }
    input.value=value;
    input.disabled=blocked||modes.length<=1;
  }
  thinking.parentElement.hidden=false;
  thinking.parentElement.querySelector('span').textContent='Thinking · '+(THINKING_LABELS[value]||'Auto');
  thinking.parentElement.title=modes.length<=1?'Модель не предоставляет выбор глубины; используется режим провайдера.':'Доступные режимы модели; Minimal не обязательно означает отключение.';
  if(!thinking.dataset.adaptiveListener){
    thinking.addEventListener('change',()=>{thinkingChoice.set(thinkingScope,thinking.value);controls();});
    thinking.dataset.adaptiveListener='1';
  }
  for (const id of ['search', 'composerProfile']) $(id).parentElement.hidden = cloud;
  workspace?.status();
  $('prompt').readOnly = !!busy;
  $('login').disabled = blocked || !db;
  $('signupContinue').disabled = blocked || !db;
  for(const id of ['emailSubmit','emailAddress','emailPassword','emailModeSignIn','emailModeSignUp','emailForgot','resetSubmit','resetPassword','resetConfirm','emailClose','emailLater','resetClose','emailLogin'])$(id).disabled=blocked||!db;
  $('topLogin').disabled = blocked || !db;
  $('topLogin').hidden = !!owner();
  document.documentElement.dataset.guest=String(!owner());
  $('logout').disabled = blocked;
  $('import').disabled = blocked || conflict;
  $('thinking').disabled = blocked || modes.length<=1;
  $('search').disabled = $('composerProfile').disabled = blocked || cloud;
  $('menuAuth').disabled = blocked || !db;
}
function updateAccount() {
  const user = session?.user,
    name =
      user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email ||
      'Гостевой режим';
  $('accountName').textContent = name;
  $('storage').textContent = user ? 'Облачная история' : 'На этом устройстве';
  const avatar = $('avatar');
  avatar.replaceChildren(icon('user'));
  const picture = safeLink(user?.user_metadata?.avatar_url || user?.user_metadata?.picture);
  if (picture?.startsWith('https:')) {
    const img = el('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = picture;
    img.onerror = () => img.replaceWith(icon('user'));
    avatar.replaceChildren(img);
  }
  const identity = el('div', 'identity'),
    text = el('span', '', name);
  if (user?.email && name !== user.email) text.append(el('small', '', user.email));
  identity.append(avatar.cloneNode(true), text);
  identity.firstChild.removeAttribute('id');
  $('identity').replaceChildren(identity);
  $('menuIdentity').replaceChildren(identity.cloneNode(true));
  $('menuAuth').textContent = user ? 'Выйти' : 'Войти / зарегистрироваться';
  $('login').hidden = !!user;
  $('emailLogin').hidden=!!user;
  $('logout').hidden = !user;
  $('syncState').textContent = loading
    ? 'Загрузка истории…'
    : conflict
      ? 'Не удалось синхронизировать историю.'
      : user
        ? 'История синхронизируется с Supabase.'
        : 'История хранится в этом браузере.';
  if (conflict) {
    const b = button('Повторить синхронизацию', null, 'secondary');
    b.textContent = 'Повторить синхронизацию';
    b.onclick = async () => {
      if (locked()) return;
      const mine = epoch;
      if (
        (await decision(
          'Загрузить сохранённую историю?',
          'Несохранённые изменения будут заменены. Их можно экспортировать в JSON.',
          'Загрузить',
        )) &&
        mine === epoch
      )
        loadAccount(session);
    };
    $('syncState').append(' ', b);
  }
  advisory();
  controls();
}
function updateServer(moved = false) {
  const state = service?.state || 'connecting',
    target = service?.target;
  const cloud = chatTarget()?.provider === 'gemini';
  const label = cloud ? 'Axion Cloud' : service?.label || 'Подключение';
  $('server').dataset.state = cloud ? 'online' : state;
  $('serverText').textContent = label;
  const d = $('diagnostics');
  d.replaceChildren(el('p', '', label));
  if (cloud)
    d.append(
      el(
        'p',
        '',
        'Kaggle выключен. Облачные модели Google, Z.ai и OpenRouter (если подключены) · только текст, без веб-поиска и файлов.',
      ),
    );
  else if (!target && service?.cloudDiagnostic?.())
    d.append(el('p', '', service.cloudDiagnostic()));
  if (target) {
    d.append(
      el(
        'p',
        '',
        'Последний сигнал: ' +
          new Date(target.heartbeat).toLocaleTimeString('ru') +
          ' · ' +
          new URL(target.base).hostname,
      ),
    );
    d.append(
      el(
        'p',
        '',
        'Vision: ' +
          (target.vision ? 'доступно' : 'выключено') +
          (target.max_tokens ? ' · Лимит: ' + target.max_tokens + ' ток.' : ''),
      ),
    );
  }
  $('reconnect').disabled = !service;
  if (moved) {
    clearFiles();
    if (
      (['agent','generation'].includes(busy?.kind) && busy.target?.provider !== 'gemini') ||
      busy?.kind === 'upload'
    ) {
      busy.controller.abort('server');
      notify('Сервер сменился или соединение прервано.');
    }
    if (!busy && current()?.messages?.length) renderMessages(false);
  }
  advisory();
  controls();
  agentPanel?.modelChanged();
  document.dispatchEvent(new Event('workspace-route-status'));
}
function renderHistory() {
  historyList(chats, active, org, archive, loading, visibleChats, () => {
    visibleChats += 80;
    renderHistory();
  });
}
function goBottom() {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (following) $('thread').scrollTop = $('thread').scrollHeight;
  });
}
$('thread').addEventListener(
  'scroll',
  () => {
    const t = $('thread');
    following = t.scrollHeight - t.scrollTop - t.clientHeight < 80;
  },
  { passive: true },
);
new ResizeObserver(() => {
  if (following && current()?.messages?.length) goBottom();
}).observe($('messages'));
const pageSize = () => Number($('historyPage').value) || 48;
const messageContext = {
  epoch: () => epoch,
  async openTask(id) {
    if (locked() || !owner()) return;
    const mine = epoch;
    try {
      const panel = await loadAgent();
      if (epoch === mine) await panel.openTask(id);
    } catch (error) {
      if (epoch === mine) errorNotice(error);
    }
  },
  canFetch: (f) =>
    !!owner() && live()?.instance === f.instance && /^[a-f0-9]{32}$/.test(f.id || ''),
  file: async (f) => {
    const mine = epoch,
      target = live();
    if (!messageContext.canFetch(f)) throw Error('Файл недоступен в этой сессии.');
    const r = await service.api('/api/artifacts/' + f.id, { signal: accountLife.signal }, target);
    const blob = await r.blob();
    if (mine !== epoch || !sameTarget(target, live())) throw Error('Сессия файла завершена.');
    return blob;
  },
  action: messageAction,
};
function renderMessages(jump = true, end = current()?.messages?.length || 0) {
  const c = current(),
    rows = c?.messages || [],
    host = $('messages'),
    start = Math.max(0, end - visibleMessages);
  const frag = document.createDocumentFragment();
  if (start > 0) {
    let remaining = start;
    const more = button('Загрузить предыдущие сообщения', null, 'earlier');
    more.textContent = 'Предыдущие сообщения · ' + remaining;
    more.onclick = () => {
      if (locked()) return;
      const first = host.querySelector('article'),
        before = first.getBoundingClientRect().top;
      const next = Math.max(0, remaining - pageSize()),
        batch = document.createDocumentFragment();
      for (const m of rows.slice(next, remaining)) batch.append(messageNode(m, messageContext));
      visibleMessages += remaining - next;
      remaining = next;
      host.insertBefore(batch, first);
      agentPanel?.place();
      if (remaining) more.textContent = 'Предыдущие сообщения · ' + remaining;
      else more.remove();
      $('thread').scrollTop += first.getBoundingClientRect().top - before;
    };
    frag.append(more);
  }
  for (const m of rows.slice(start, end)) frag.append(messageNode(m, messageContext));
  host.replaceChildren(frag);
  agentPanel?.place();
  if (jump) {
    following = true;
    goBottom();
  }
}
function render(jump = true) {
  const c = current(),
    empty = !c?.messages?.length,
    holder = $(empty ? 'welcomeComposer' : 'threadComposer'),
    unit = $('composeUnit');
  if (unit.parentElement !== holder) holder.append(unit);
  $('welcome').hidden = !empty;
  $('layout').classList.toggle('active-thread', !empty);
  $('crumb').textContent = c?.title || 'Новый чат';
  renderMessages(jump);
  renderHistory();
  updateAccount();
  workspace?.render();
  if(agentPanel)void agentPanel.restore(c);
  else if(c?.messages?.some(m=>m.meta?.startsWith('Axion Agent · ')))void loadAgent().then(p=>p.restore(current())).catch(errorNotice);
  fitPrompt();
}
function clearFiles() {
  for (const url of previews.values()) URL.revokeObjectURL(url);
  previews.clear();
  files = [];
  drawFiles();
}
function drawFiles() {
  const root = $('attachments');
  root.replaceChildren();
  for (const f of files) {
    const card = el('div', 'attachment enter'),
      src = previews.get(f);
    if (src) {
      const img = el('img');
      img.alt = '';
      img.src = src;
      card.append(img);
    } else card.append(icon('file'));
    const name = el('span', '', f.name);
    name.append(el('small', '', sizeLabel(f.size)));
    const rm = button('Убрать ' + f.name, 'x');
    rm.onclick = () => {
      if (locked()) return;
      files = files.filter((item) => item !== f);
      if (src) URL.revokeObjectURL(src);
      previews.delete(f);
      drawFiles();
      controls();
    };
    card.append(name, rm);
    root.append(card);
  }
}
async function selectChat(id) {
  if (locked()) return;
  drafts.set(active, $('prompt').value);
  active = id;
  if (id) workspace?.conversation();
  else workspace?.blank();
  visibleMessages = pageSize();
  $('prompt').value = drafts.get(id) || '';
  clearFiles();
  closeMobileSide();
  const c = current();
  if (c && !Array.isArray(c.messages) && owner()) {
    const job = begin('history');
    if (!job) return;
    $('messages').replaceChildren(el('div', 'skeleton'));
    try {
      await hydrateChats(db, owner(), [c], accountLife.signal);
    } catch (e) {
      if (validJob(job)) {
        active = null;
        errorNotice(e);
      }
    } finally {
      if (!validJob(job)) return;
      finish(job);
    }
  }
  render();
  const view = id ? $('messages') : $('welcome');
  view.classList.remove('enter');
  requestAnimationFrame(() => view.classList.add('enter'));
}
function newChat() {
  if (locked()) return;
  archive = false;
  drafts.delete(null);
  selectChat(null);
  $('prompt').value = '';
  fitPrompt();
  controls();
  $('prompt').focus();
}
function localSave() {
  if (localStorage.getItem('axion-pages-guest-v1') !== guestVersion)
    throw Error(
      'История изменилась в другой вкладке. Экспортируйте изменения перед синхронизацией.',
    );
  writeGuest(chats);
  guestVersion = localStorage.getItem('axion-pages-guest-v1');
}
async function save(c, job) {
  if (!validJob(job)) throw new DOMException('Session changed', 'AbortError');
  try {
    if (owner()) {
      // Stopping generation must still persist its accepted user and partial answer.
      const saved = await persistChat(db, owner(), c, accountLife.signal);
      if (validJob(job)) Object.assign(c, saved);
    } else {
      c.updated_at = new Date().toISOString();
      localSave();
    }
  } catch (e) {
    if (validJob(job)) {
      conflict = true;
      updateAccount();
    }
    throw e;
  }
}
async function loadAccount(next, restoredDraft='') {
  const mine = ++epoch;
  agentPanel?.reset();$('workMode').value='chat';
  accountLife.abort();
  accountLife = new AbortController();
  busy?.controller.abort('account');
  busy = null;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  clearPreview();
  clearFiles();
  service?.resetScope();
  session = next;
  selectedModel = next?'auto':GUEST_GEMMA_IDS[0];
  agentCloudConsent.clear();
  cloudConsentEpoch = -1;
  guestConsentEpoch=-1;
  void service?.refreshCloud();
  initialized = true;
  loading = true;
  conflict = false;
  archive = false;
  drafts = new Map();
  org = readOrganization(owner());
  chats = [];
  active = null;
  searchLoad = null;
  visibleMessages = pageSize();
  visibleChats = 80;
  $('prompt').value = '';
  $('query').value = '';
  $('results').replaceChildren();
  $('actionBody').replaceChildren();
  notify('');
  render();
  try {
    let loaded;
    if (next) loaded = await fetchChats(db, next.user.id, accountLife.signal);
    else {
      guestVersion = localStorage.getItem('axion-pages-guest-v1');
      loaded = readGuest();
    }
    if (mine !== epoch) return;
    chats = loaded;
    active = chats.find((c) => !org.get(c.id)?.archived)?.id || null;
    if(!restoredDraft && next && current()) await hydrateChats(db, next.user.id, [current()], accountLife.signal);
  } catch (e) {
    if (mine === epoch) {
      conflict = true;
      errorNotice(e);
    }
  } finally {
    if (mine === epoch) {
      if(restoredDraft){active=null;workspace?.blank();drafts.set(null,restoredDraft);$('prompt').value=restoredDraft;}
      loading = false;
      render();
      if(restoredDraft){notify(next?'Черновик восстановлен. Нажмите отправить, чтобы получить ответ.':'Черновик сохранён. Войдите, когда будете готовы.');$('prompt').focus();}
    }
  }
}
async function mutate(fn) {
  if (conflict) return;
  const job = begin('history');
  if (!job) return;
  try {
    await fn(job);
  } catch (e) {
    if (validJob(job)) errorNotice(e);
  } finally {
    if (validJob(job)) {
      finish(job);
      render(false);
    }
  }
}
function find() {
  if (locked()) return;
  const dialog = $('finder');
  $('query').value = '';
  searchChats();
  dialog.showModal();
  $('query').focus();
}
let searchLoad = null;
async function searchChats() {
  const q = $('query').value.trim().toLocaleLowerCase(),
    frag = document.createDocumentFragment();
  let count = 0;
  if (q && owner() && chats.some((c) => !c.messages)) {
    const mine = epoch;
    try {
      if (!searchLoad || searchLoad.epoch !== mine) {
        searchLoad = { epoch: mine, promise: hydrateChats(db, owner(), chats, accountLife.signal) };
      }
      $('results').replaceChildren(el('div', 'skeleton'));
      await searchLoad.promise;
      if (mine !== epoch || q !== $('query').value.trim().toLocaleLowerCase()) return;
    } catch (e) {
      if (mine === epoch) {
        $('results').replaceChildren(el('p', '', e.message));
      }
      return;
    } finally {
      if (searchLoad?.epoch === mine) searchLoad = null;
    }
  }
  for (const c of chats) {
    const match = !q || c.title.toLocaleLowerCase().includes(q);
    const hit = match ? null : c.messages.find((m) => m.content?.toLocaleLowerCase().includes(q));
    if (!match && !hit) continue;
    const b = button(c.title, null, 'list-hit');
    b.textContent = c.title;
    if (hit) b.append(el('small', '', hit.content.slice(0, 110)));
    b.onclick = () => {
      archive = !!org.get(c.id)?.archived;
      closeDialog($('finder'));
      selectChat(c.id);
    };
    frag.append(b);
    if (++count >= 80) break;
  }
  if (!count) frag.append(el('p', '', q ? 'Совпадений нет.' : 'История пока пуста.'));
  $('results').replaceChildren(frag);
}
function organize(chat, key) {
  const old = org.get(chat.id) || {},
    updated = { ...old, [key]: !old[key] };
  const next = new Map(org);
  next.set(chat.id, updated);
  try {
    writeOrganization(owner(), next);
    org = next;
    if (key === 'archived' && chat.id === active) selectChat(null);
    renderHistory();
  } catch {
    notify('Не удалось сохранить организацию чатов на устройстве.');
  }
}
function chatMenu(c) {
  const mine = epoch,
    d = $('actionDialog'),
    body = $('actionBody');
  $('actionTitle').textContent = c.title;
  body.replaceChildren();
  function item(label, glyph, action) {
    const b = button(label, null, 'menu-item');
    b.append(icon(glyph), label);
    b.onclick = () => {
      d.addEventListener(
        'close',
        () => {
          if (mine === epoch && !locked()) action();
        },
        { once: true },
      );
      closeDialog(d);
    };
    body.append(b);
  }
  item('Переименовать', 'compose', async () => {
    const name = await decision('Название чата', '', 'Сохранить', c.title);
    if (name && mine === epoch)
      mutate(async (job) => {
        c.title = name.slice(0, 160);
        await save(c, job);
      });
  });
  item(org.get(c.id)?.pinned ? 'Открепить' : 'Закрепить', 'pin', () => organize(c, 'pinned'));
  item(org.get(c.id)?.archived ? 'Вернуть из архива' : 'В архив', 'archive', () =>
    organize(c, 'archived'),
  );
  item('Экспорт чата', 'download', () => exportChats([c]));
  item('Удалить чат', 'trash', async () => {
    if (
      !(await decision('Удалить чат?', '«' + c.title + '» будет удалён из истории.', 'Удалить')) ||
      mine !== epoch
    )
      return;
    await mutate(async (job) => {
      if (owner() && c.revision) {
        const { data, error } = await db
          .from(CHAT_TABLE)
          .delete()
          .eq('owner', owner())
          .eq('id', c.id)
          .eq('revision', c.revision)
          .select('id')
          .abortSignal(accountLife.signal);
        if (!validJob(job)) return;
        if (error || data?.length !== 1) {
          conflict = true;
          throw Error('Удаление не подтверждено. Проверьте синхронизацию.');
        }
      }
      const row = [...$('chats').querySelectorAll('.chatrow')].find((n) => n.dataset.id === c.id);
      if (row) {
        row.classList.add('leaving');
        await Promise.allSettled(row.getAnimations().map((a) => a.finished));
      }
      if (!validJob(job)) return;
      chats = chats.filter((t) => t !== c);
      drafts.delete(c.id);
      if (active === c.id) {
        active = null;
        clearFiles();
        $('prompt').value = '';
      }
      if (!owner()) localSave();
    });
  });
  d.showModal();
}
async function messageAction(kind, m) {
  if (locked() || conflict) return;
  const c = current(),
    i = c?.messages.indexOf(m),
    mine = epoch;
  if (i == null || i < 0) return;
  if (kind === 'delete') {
    if (
      (await decision('Удалить сообщение?', 'Сообщение будет удалено из этого чата.', 'Удалить')) &&
      mine === epoch
    )
      await mutate(async (job) => {
        c.messages.splice(i, 1);
        await save(c, job);
      });
    return;
  }
  if (kind === 'branch') {
    await mutate(async (job) => {
      const branch = makeChat('Ветка · ' + c.title, structuredClone(c.messages.slice(0, i + 1)));
      chats.unshift(branch);
      active = branch.id;
      archive = false;
      clearFiles();
      $('prompt').value = '';
      await save(branch, job);
    });
    return;
  }
  if (!ready()) {
    notify('Для генерации нужны вход и доступный сервер.');
    return;
  }
  const index =
    kind === 'edit' ? i : c.messages.slice(0, i).findLastIndex((msg) => msg.role === 'user');
  if (index < 0) return;
  const user = c.messages[index],
    text =
      kind === 'edit'
        ? await decision(
            'Изменить сообщение',
            'Ответ появится в новой ветке.',
            'Отправить',
            user.content,
          )
        : user.content;
  if (!text || epoch !== mine || locked() || !ready()) return;
  const branch = makeChat('Ветка · ' + c.title, structuredClone(c.messages.slice(0, index)));
  await send({
    branch,
    text,
    attachments: (user.attachments || []).filter((f) => f.instance === live()?.instance),
  });
}
async function exportChats(rows) {
  const mine = epoch;
  if (owner()) {
    try {
      await hydrateChats(db, owner(), rows, accountLife.signal);
    } catch (e) {
      if (mine === epoch) errorNotice(e);
      return;
    }
  }
  if (mine !== epoch) return;
  download(
    new Blob(
      [
        JSON.stringify(
          { version: 2, chats: rows.map((c) => ({ ...c, organization: org.get(c.id) })) },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    ),
    'axion-history.json',
  );
}
async function importFile(file) {
  if (!file || file.size > 12000000) {
    notify('Выберите JSON-файл до 12 МБ.');
    return;
  }
  await mutate(async (job) => {
    const raw = JSON.parse(await file.text()),
      incoming = importedChats(raw);
    if (!validJob(job)) return;
    if (owner()) {
      const account = owner();
      const { data, error } = await db
        .from(CHAT_TABLE)
        .insert(incoming.map((c) => ({ ...c, owner: account, revision: 1 })))
        .select('id,revision')
        .abortSignal(accountLife.signal);
      if (!validJob(job)) return;
      if (error || data?.length !== incoming.length)
        throw Error('Не удалось подтвердить импорт в облако. Обновите историю перед повтором.');
      incoming.forEach((c) => (c.revision = 1));
    }
    const source = Array.isArray(raw) ? raw : raw.chats;
    incoming.forEach((c, i) => {
      const o = source[i].organization;
      if (o) org.set(c.id, { archived: o.archived === true, pinned: o.pinned === true });
    });
    chats.unshift(...incoming);
    active = incoming[0].id;
    archive = !!org.get(active)?.archived;
    clearFiles();
    $('prompt').value = '';
    if (!owner()) localSave();
    writeOrganization(owner(), org);
    closeDialog($('prefs'));
    notify('Импортировано чатов: ' + incoming.length);
  });
}
async function upload(list) {
  if(owner()&&$('workMode').value==='agent'){const mine=epoch,p=await loadAgent();if(mine===epoch)p.stage(list);return;}
  if (!list.length || locked()) return;
  if (!localReady()) {
    notify('Для загрузки файлов нужен работающий Kaggle. В облачном режиме доступен только текст.');
    return;
  }
  const target = live(),
    job = begin('upload');
  if (!job) return;
  try {
    if (files.length + list.length > 4) throw Error('К сообщению можно прикрепить до 4 файлов.');
    for (const f of list) {
      if (f.size > 8000000) throw Error('Максимальный размер файла — 8 МБ.');
      if (f.type.startsWith('image/') && !target.vision)
        throw Error('Анализ изображений сейчас недоступен.');
    }
    for (const f of list) {
      notify('Загрузка: ' + f.name);
      const data = await new Promise((ok, no) => {
        const reader = new FileReader();
        reader.onload = () => ok(reader.result.split(',')[1]);
        reader.onerror = () => no(Error('Не удалось прочитать файл.'));
        reader.readAsDataURL(f);
      });
      if (!validJob(job)) return;
      const r = await service.api(
        '/api/files/upload',
        {
          method: 'POST',
          body: JSON.stringify({ name: f.name, data }),
          signal: job.controller.signal,
        },
        target,
      );
      const result = await r.json();
      if (!validJob(job) || !sameTarget(live(), target)) return;
      if (typeof result.id !== 'string') throw Error('Сервер не подтвердил загрузку.');
      const attachment = {
        id: result.id,
        name: result.name || f.name,
        size: f.size,
        type: f.type,
        instance: target.instance,
      };
      files.push(attachment);
      if (/^image\/(png|jpeg|webp|gif|avif)$/.test(f.type))
        previews.set(attachment, URL.createObjectURL(f));
      drawFiles();
    }
    notify('');
  } catch (e) {
    if (validJob(job)) errorNotice(e);
  } finally {
    finish(job);
  }
}
function showSignup(reminder=false){
  if(owner()||locked())return;
  closeMobileSide();
  if(!$('signupDialog').open){
    setAuthMode(reminder===true?'signup':'signin');
    $('signupIntro').textContent=reminder===true?'Нравится Axion? Создайте аккаунт, чтобы открыть остальные модели и синхронизировать новые чаты. Можно продолжать пользоваться Gemma без регистрации.':'Gemma 4 доступна без регистрации, когда гостевой режим включён. Для остальных моделей войдите или создайте аккаунт.';
    $('emailLater').textContent=reminder===true?'Продолжить без аккаунта':'Пока не сейчас';
    $('signupDialog').showModal();
  }
}
async function send(options = {}) {
  if(locked())return;
  const resume = options.agentResume;
  if (resume && (!owner() || conflict || resume.owner !== owner() || resume.chat_id !== active)) {
    notify('Откройте задачу в исходном чате и проверьте синхронизацию.');
    return;
  }
  if(!owner()&&!ready()){
    if(!(options.text||$('prompt').value).trim())return;
    if(!isGuestGemma(selectedModel)){showSignup();return;}
    if(conflict){notify('Сначала восстановите локальную историю.');return;}
    const check=begin('guest-check');if(!check)return;
    try{await service?.refreshGuest(true);}finally{if(!validJob(check))return;finish(check);}
    if(!ready()){notify(service?.guestDiagnostic?.()||'Гостевая Gemma пока недоступна. Повторите попытку.');return;}
  }
  if(!resume && !ready())return;
  const attachments = resume ? [] : options.attachments || files.slice(),
    text =
      options.agentResume?.state.goal || options.text ||
      $('prompt').value.trim() ||
      (attachments.length ? 'Проанализируй вложения.' : '');
  if (!text) return;
  const selection = resume ? options.taskModel : selectedModel;
  const target = resume ? service.agentTarget(selection) : chatTarget();
  if (!target) {
    agentPanel?.modelChanged();
    notify('Выбранная модель недоступна. Выберите другую модель для задачи.');
    return;
  }
  const cloudModel =
    target.provider === 'gemini' && target.modelSelection
      ? target.models.length === 1
        ? target.models[0]
        : selection
      : undefined;
  const choice=options.agentResume?'agent':options.branch?'chat':$('workMode').value;
  const mode=modeFor(choice,text,owner(),supportsThinking(cloudModel||'local',target));
  if (target.provider === 'gemini') {
    if (attachments.length) {
      notify('Облачный режим не поддерживает вложения.');
      return;
    }
    if (mode !== 'agent' && !target.guest && cloudConsentEpoch !== epoch && !selectedModel.startsWith('or:')) {
      if (
        !window.confirm(
          'Kaggle недоступен. Ваш текст и недавняя история чата будут отправлены выбранному облачному провайдеру (Google, Z.ai или OpenRouter). Не отправляйте конфиденциальные данные. Продолжить в облачном режиме?',
        )
      )
        return;
      cloudConsentEpoch = epoch;
    }
  }
  const guest=target.guest===true;
  if(guest){
    if(!isGuestGemma(cloudModel))return;
    if(guestConsentEpoch!==epoch){
      if(!window.confirm('Гостевой режим Gemma 4: только для совершеннолетних пользователей в разрешённых регионах и для допустимых Google профессиональных задач. Текст и история передаются Google. Не отправляйте конфиденциальные данные. Подтверждаете условия и отправку?'))return;
      guestConsentEpoch=epoch;
    }
  }
  const isOr = cloudModel?.startsWith('or:');
  const isGoogle=target.provider==='gemini' && keyProvider(cloudModel)==='google';
  const googleSource=isGoogle?target.googleSource:null;
  const backoff=(isOr||isGoogle)?service?.openrouterBackoff?.(cloudModel,target):null;
  if(backoff){notify(failureText(backoff));advisory();return;}
  const advancedGoogle=isGoogle && isAdvancedGoogle(cloudModel);
  if(mode==='agent' && target.provider==='gemini') {
    if(!owner() || guest) return;
    if((isOr && !target.openrouterSource) || (advancedGoogle && !googleSource)) {
      notify('У выбранной модели нет доступного источника ключа.');
      return;
    }
    const model = agentModel(target, selection);
    const source = isOr ? target.openrouterSource : googleSource;
    const permission = JSON.stringify([target.base, model, source]);
    if(!agentCloudConsent.has(permission)) {
      const label = modelName(model,target) || model;
      const key = source ? ' Источник ключа: ' + keySourceName(source) + '.' : '';
      if(!window.confirm('Разрешить агенту использовать ' + label + ' в этой сессии? Цель задачи, включённая память и результаты инструментов, включая фрагменты файлов, будут передаваться облачному провайдеру. Действуют его правила и тарифы.' + key)) return;
      agentCloudConsent.add(permission);
    }
  } else {
    if (isOr && (!target.openrouterSource || !window.confirm('Текст и история передаются OpenRouter и выбранному провайдеру. Источник ключа: '+({personal:'личный',community:'общественный',server:'серверный'}[target.openrouterSource] || 'неизвестный')+'. Владелец ключа может видеть статистику; настройки аккаунта провайдера могут влиять на конфиденциальность. Продолжить?'))) return;
    if(isGoogle && googleSource && !window.confirm('Google AI Studio · источник ключа: '+keySourceName(googleSource)+'. История передаётся Google; тариф и правила обработки данных зависят от проекта владельца. Не отправляйте конфиденциальную информацию. Продолжить?'))return;
    if(advancedGoogle && (!googleSource || !window.confirm('Новая Gemini: доступ и стоимость зависят от проекта Google. Подтвердить использование выбранного ключа для этой модели?')))return;
  }
  const levels=thinkingModes(cloudModel||'local',target);
  const effort=mode==='think'?($('thinking').value==='off'||$('thinking').value==='auto'?(levels.includes('medium')?'medium':levels.at(-1)):$('thinking').value):levels.includes('off')?'off':levels.includes('minimal')?'minimal':'auto';
  const reasoningEffort = normalizeThinking(target.provider==='gemini'?cloudModel:'local',target,effort);
  const routedModel = cloudRequestModel(cloudModel, target, reasoningEffort);
  if(mode==='agent'){
    if(!owner()||guest)return;
    if(attachments.length){notify('Прикрепите текстовые файлы в режиме Agent.');return;}
    const job=begin('agent');if(!job)return;job.target=target;
    try{
      const panel=await loadAgent();if(!validJob(job))return;
      await panel.run({job,goal:text,model:agentModel(target, selection),target,resume,approved:options.agentApproved,
        params:{...(routedModel?{cloud_model:routedModel}:{}),reasoning_effort:reasoningEffort,...(isOr?{openrouter_consent:true,openrouter_source:target.openrouterSource}:{}),...(isGoogle&&googleSource?{google_consent:true,google_source:googleSource,google_advanced_consent:advancedGoogle}:{})},
        async prepareChat(id,row){if(!validJob(job))throw Error('Сессия изменилась.');
          const c=current()||{...makeChat(),id};if(!chats.includes(c))chats.unshift(c);active=c.id;archive=false;
          if(c.title==='Новый чат')c.title=text.slice(0,55);
          c.messages.push({role:'user',content:text},{role:'assistant',content:'Рабочая область задачи',meta:'Axion Agent · '+row.id});
          await save(c,job);if(!validJob(job))return;$('prompt').value='';drafts.delete(active);render();
        }
      });
    }catch(e){if(validJob(job))errorNotice(e);}finally{finish(job);}return;
  }
  const job = begin('generation');
  if (!job) return;
  job.target = target;
  const started = performance.now();
  let outcome = 'done',
    requested = false;
  const c = options.branch || current() || makeChat();
  if (!chats.includes(c)) chats.unshift(c);
  active = c.id;
  archive = false;
  drafts.delete(active);
  drafts.delete(null);
  c.messages.push({ role: 'user', content: text, attachments });
  if (c.title === 'Новый чат') c.title = text.slice(0, 55);
  clearFiles();
  $('prompt').value = '';
  notify('');
  render();
  const signal = job.controller.signal;
  let m;
  try {
    const [{ generate }] = await Promise.all([import('./src/generation.js?v=router-clean-1'), save(c, job)]);
    if (!validJob(job)) return;
    signal.throwIfAborted();
    const payload = {
      messages: requestMessages(c.messages, target),
      ...(routedModel ? { cloud_model: routedModel } : {}),
      ...(guest?{guest_consent:true}:{}),
      ...(isOr ? {openrouter_consent:true,openrouter_source:target.openrouterSource} : {}),
      ...(isGoogle && googleSource?{google_consent:true,google_source:googleSource,...(advancedGoogle?{google_advanced_consent:true}:{})}:{}),
      chat_id: c.id,
      reasoning_effort: reasoningEffort,
      web_mode: $('search').value,
      max_new_tokens: Math.min(
        Math.max(64, Number($('budget').value) || 32000),
        outputCap(cloudModel, target),
      ),
      intelligence_profile: $('profile').value,
      self_verify: $('verify').checked,
      sampling_mode: 'greedy',
      loop_passes: 1,
      archive: false,
    };
    m = {
      role: 'assistant',
      content: '',
      reason: '',
      incomplete: true,
      ...(target.provider === 'gemini' ? { meta: guest?'Gemma 4 · гостевой режим':isOr ? 'OpenRouter · облако' : cloudModel === 'glm-4.7-flash' ? 'Z.ai · облако' : 'Google AI · облако' } : {}),
    };
    c.messages.push(m);
    requested = true;
    await generate({ service, target, payload, message: m, signal, host: $('messages') });
  } catch (e) {
    outcome = signal.aborted ? 'cancelled' : 'error';
    if (validJob(job)) {
      if (signal.aborted)
        notify(
          signal.reason === 'server' ? 'Соединение с сервером прервано.' : 'Генерация остановлена.',
        );
      else errorNotice(e);
    }
  } finally {
    if (requested && validJob(job))
      recordUsage(owner() || 'guest', {
        date: new Date().toISOString(),
        status: outcome,
        duration: Math.round(performance.now() - started),
        ...m?.metrics,
      });
    if (m && validJob(job)) {
      try {
        await save(c, job);
      } catch (e) {
        if (validJob(job)) errorNotice(e);
      }
    }
    if (validJob(job)) {
      const liveBox = $('messages').querySelector('[data-generating]');
      if (m && liveBox) {
        const openActivity =
          liveBox.querySelector('.panel-summary')?.getAttribute('aria-expanded') === 'true';
        const finalBox = messageNode(m, messageContext);
        liveBox.replaceWith(finalBox);
        if (openActivity) finalBox.querySelector('.panel-summary')?.click();
      }
      const remind=guest&&!owner()&&requested&&outcome==='done'&&!signal.aborted&&m?.incomplete===false&&!!m.content?.trim()&&guestReminder.completed();
      finish(job);
      advisory();
      renderHistory();
      updateAccount();
      if (following) goBottom();
      if(remind)showSignup(true);
    }
  }
}
installShell({
  controls,
  locked,
  find,
  newChat,
  pageSize: () => {
    if (!busy) {
      visibleMessages = pageSize();
      renderMessages(false);
    }
  },
});
$('newChat').onclick = newChat;
$('archived').onclick = () => {
  archive = !archive;
  renderHistory();
};
$('findChat').onclick = find;
let searchTimer;
$('query').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchChats, 80);
};
$('chats').onclick = (e) => {
  const b = e.target.closest('button'),
    row = b?.closest('.chatrow');
  if (!row || locked()) return;
  const c = chats.find((t) => t.id === row.dataset.id);
  if (!c) return;
  if (b.dataset.menu) chatMenu(c);
  else selectChat(c.id);
};
$('composer').onsubmit = (e) => {
  e.preventDefault();
  send();
};
$('prompt').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    if (!e.repeat) send();
  }
};
$('stop').onclick = () => {
  busy?.controller.abort('user');
  controls();
};
$('attach').onclick = () => $($('workMode').value==='agent'?'agentFiles':'file').click();
$('file').onchange = () => {
  upload([...$('file').files]);
  $('file').value = '';
};
$('prompt').onpaste = (e) => {
  const fs = [...(e.clipboardData?.files || [])];
  if (fs.length) {
    e.preventDefault();
    upload(fs);
  }
};
for (const name of ['dragenter', 'dragover', 'dragleave', 'drop'])
  document.addEventListener(name, (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    const over = $('composer').contains(e.target);
    $('composer').classList.toggle(
      'dragging',
      over && (name === 'dragenter' || name === 'dragover'),
    );
    if (name === 'drop' && over) upload([...e.dataTransfer.files]);
  });
$('preview').addEventListener('close', clearPreview);
$('export').onclick = () => exportChats(chats);
$('import').onclick = () => $('importFile').click();
$('importFile').onchange = () => {
  importFile($('importFile').files[0]);
  $('importFile').value = '';
};
$('reconnect').onclick = () => service?.poll(true);
$('menuProfile').onclick = () => {
  $('accountMenu').addEventListener('close', () => settings('account'), { once: true });
  closeDialog($('accountMenu'));
};
$('menuAuth').onclick = () => {
  $('accountMenu').close();
  if(owner())$('logout').click();else showSignup();
};
$('topLogin').onclick=showSignup;
$('emailLogin').onclick=()=>{$('prefs').close();showSignup();};
$('signupContinue').onclick=()=> $('login').click();
function setAuthMode(mode){
 if(!authModes.includes(mode))return;
 authMode=mode;
 const signUp=mode==='signup',forgot=mode==='forgot';
 $('signupTitle').textContent=forgot?'Восстановление пароля':signUp?'Создать аккаунт':'Войти в Axion';
 $('emailModeSignIn').setAttribute('aria-pressed',String(mode==='signin'));
 $('emailModeSignUp').setAttribute('aria-pressed',String(signUp));
 $('emailPasswordField').hidden=forgot;
 $('emailPassword').required=!forgot;
 $('emailPassword').autocomplete=signUp?'new-password':'current-password';
 $('emailPassword').minLength=signUp?8:1;
 $('emailPassword').value='';
 $('emailSubmit').textContent=forgot?'Отправить ссылку':signUp?'Зарегистрироваться':'Войти';
 $('emailForgot').hidden=forgot;
 $('emailStatus').textContent='';
}
$('emailModeSignIn').onclick=()=>setAuthMode('signin');
$('emailModeSignUp').onclick=()=>setAuthMode('signup');
$('emailForgot').onclick=()=>setAuthMode('forgot');
$('signupDialog').addEventListener('close',()=>{
 $('emailPassword').value='';$('emailAddress').value='';$('emailStatus').textContent='';
 if(!owner()&&!oauthBusy&&!emailBusy)$('prompt').focus();
});
for(const id of ['signupDialog','resetDialog']){
 $(id).addEventListener('cancel',e=>{if(emailBusy||oauthBusy){e.preventDefault();e.stopImmediatePropagation();}},true);
 $(id).addEventListener('click',e=>{if(emailBusy||oauthBusy)e.stopImmediatePropagation();},true);
}
$('emailForm').onsubmit=async e=>{
 e.preventDefault();
 if(locked()||!db||owner())return;
 const mode=authMode,email=$('emailAddress').value.trim(),password=$('emailPassword').value;
 if(!email||(mode==='signup'&&!validPassword(password)))return;
 const draft=$('prompt').value;
 emailBusy=true;controls();$('emailStatus').textContent='Подключение…';
 try{
   let result;
   if(mode==='forgot')result=await db.auth.resetPasswordForEmail(email,{redirectTo:callbackURL(location,'recovery')});
   else if(mode==='signup')result=await db.auth.signUp({email,password,options:{emailRedirectTo:callbackURL(location,'signup')}});
   else result=await db.auth.signInWithPassword({email,password});
   if(result.error)throw result.error;
   if(mode==='forgot'){
     $('emailStatus').textContent='Если аккаунт существует, вы получите письмо для восстановления пароля. Откройте ссылку в этом браузере.';
   }else if(result.data?.session?.user?.email_confirmed_at){
     try{clearGuestDraft(sessionStorage);}catch{}
     await loadAccount(result.data.session,draft);
     notify('Вход выполнен.'+(draft?' Черновик восстановлен.':''));
   }else if(mode==='signup'){
     if(result.data?.session){await db.auth.signOut({scope:'local'});throw Error('confirmation_required');}
     try{saveGuestDraft(sessionStorage,draft);}catch{}
     $('emailStatus').textContent='Проверьте почту. Если регистрация доступна, придёт ссылка подтверждения. Откройте её в этом браузере, затем войдите.';
   }else{
     if(result.data?.session)await db.auth.signOut({scope:'local'});
     $('emailStatus').textContent='Подтвердите адрес электронной почты.';
   }
 }catch(err){
   $('emailStatus').textContent=authMessage(err,mode);
 }finally{
   $('emailPassword').value='';emailBusy=false;controls();
 }
};
$('resetDialog').addEventListener('close',()=>{$('resetPassword').value='';$('resetConfirm').value='';$('resetStatus').textContent='';});
$('resetForm').onsubmit=async e=>{
 e.preventDefault();
 if(locked()||!db||!owner())return;
 const password=$('resetPassword').value;
 if(!validPassword(password)||password!==$('resetConfirm').value){$('resetStatus').textContent='Пароли должны совпадать и содержать не менее 8 символов.';return;}
 const account=owner(),mine=epoch;
 emailBusy=true;controls();
 try{
   const {error}=await db.auth.updateUser({password});
   if(error)throw error;
   if(owner()===account&&epoch===mine){$('resetDialog').close();notify('Пароль изменён.');}
 }catch(err){$('resetStatus').textContent=authMessage(err,'reset');}
 finally{$('resetPassword').value='';$('resetConfirm').value='';emailBusy=false;controls();}
};
$('login').onclick = async () => {
  if (locked() || !db || owner()) return;
  try {const text=$('prompt').value;if(text.trim()&&!saveGuestDraft(sessionStorage,text))notify('Черновик не удалось сохранить в браузере. Скопируйте сообщение перед входом.');} catch {}
  oauthBusy = true;
  controls();
  try {
    const { error } = await db.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
  } catch {
    try{clearGuestDraft(sessionStorage);}catch{}
    if($('signupDialog').open)$('signupDialog').close();
    notify('Не удалось начать вход Google. Проверьте соединение и настройки OAuth.');
    oauthBusy = false;
    controls();
  }
};
$('logout').onclick = async () => {
  if (locked()) return;
  oauthBusy = true;
  controls();
  try {
    const { error } = await db.auth.signOut({ scope: 'local' });
    if (error) throw error;
  } catch {
    notify('Не удалось выйти из аккаунта.');
  } finally {
    oauthBusy = false;
    controls();
  }
};
window.addEventListener('storage', (e) => {
  if (!owner() && !locked() && !conflict && e.key === 'axion-pages-guest-v1') loadAccount(null);
});
async function start() {
  render();
  const url = new URL(location.href),
    hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('code');
  const recovery=url.searchParams.get('axion_auth')==='recovery';
  let exchangedRecovery=false;
  const denied = url.searchParams.get('error') || hash.get('error');
  const legacyToken = hash.has('access_token') || hash.has('refresh_token');
  if (code || denied || legacyToken || recovery) {
    for (const key of ['code', 'error', 'error_code', 'error_description','axion_auth'])
      url.searchParams.delete(key);
    url.hash = '';
    history.replaceState(null, '', url.pathname + url.search);
  }
  let restoredDraft='';
  // Only restore an explicitly saved, short-lived, same-tab guest draft after an OAuth callback.
  try {if(code||denied)restoredDraft=takeGuestDraft(sessionStorage);else clearGuestDraft(sessionStorage);}catch{}
  let authError =
    denied === 'access_denied'
      ? 'Вход отменён.'
      : denied || legacyToken
        ? 'Не удалось подтвердить вход. Попробуйте снова.'
        : '';
  try {
    const { createClient } = await import('./assets/vendor/auth.js'),
      cfg = window.AXION_CONFIG;
    db = createClient(cfg.supabaseUrl, cfg.publishableKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    service = new Backend(db, cfg, () => ({ owner: owner(), epoch }), updateServer);
    service.poll();
    if (code && !denied) {
      const { error } = await db.auth.exchangeCodeForSession(code);
      if (error)
        authError = 'Ссылка для входа истекла или была открыта в другом браузере. Войдите снова.';
      else exchangedRecovery=recovery;
    }
    const { data, error } = await db.auth.getSession();
    if (error) authError = 'Не удалось восстановить вход. Войдите снова.';
    const restoreAllowed=(!data?.session)||(!!code&&!authError&&!denied&&!!data.session);
    await loadAccount(data?.session || null,restoreAllowed&&!recovery?restoredDraft:'');
    if(exchangedRecovery&&!authError&&owner())$('resetDialog').showModal();
    db.auth.onAuthStateChange((event, next) => {
      setTimeout(() => {
        if(emailBusy)return; // Email actions synchronize their own session before unlocking.
        if (!initialized || owner() !== (next?.user.id || null)) loadAccount(next);
        else {
          session = next;
          if (event === 'USER_UPDATED') updateAccount();
        }
      }, 0);
    });
    if (authError) notify(authError);
  } catch {
    await loadAccount(null,recovery?'':restoredDraft);
    notify(
      authError || 'Не удалось подключиться к Supabase. Проверьте соединение и конфигурацию сайта.',
    );
  }
}
async function loadAgent(){
 if(!agentPromise)agentPromise=import('./src/agent/panel.js?v=resume-3').then(({createPanel})=>agentPanel=createPanel({
   db:()=>db,service:()=>service,owner,life:()=>accountLife.signal,epoch:()=>epoch,chat:current,chatId:()=>active||newId(),open:selectChat,
   modelLabel:id=>modelName(id,service.cloudLive() || routeTarget())||id,
   explore:task=>workspace.exploreTask(task), locked, begin, finish,
   mode:()=>$('workMode').value,scroll:()=>requestAnimationFrame(()=>$('agentPanel').scrollIntoView({block:'nearest'})),
   resume:(r,approved,taskModel)=>send({agentResume:r,agentApproved:approved,taskModel}),
   async completed(r, job) {
     const chat = current();
     const marker = chat?.messages.find(m => m.meta === 'Axion Agent · ' + r.id);
     if (!marker || !validJob(job)) return;
     marker.content = r.state.summary;
     await save(chat, job);
     if (validJob(job)) renderMessages(false);
   }
 })).catch(e=>{agentPromise=null;throw e;});
 return agentPromise;
}
$('prefs').addEventListener('workspace-settings', async (event) => {
  if (event.detail !== 'agent') return;
  const mine = epoch;
  $('agentOptions').disabled = true;
  $('agentSettingsMessage').textContent = '';
  try {
    const { showAgentSettings } = await import('./src/agent/preferences.js?v=resume-3');
    if (mine === epoch && $('prefs').open) showAgentSettings(owner);
  } catch (error) { errorNotice(error); }
});
$('manageAgent').onclick=async()=>{if(!owner())return showSignup();$('prefs').close();try{await (await loadAgent()).manage();}catch(e){errorNotice(e);}};
$('workMode').onchange=controls;
$('agentFiles').onchange=async()=>{const mine=epoch,selected=[...$('agentFiles').files];$('agentFiles').value='';const p=await loadAgent();if(mine===epoch&&owner())p.stage(selected);};
workspace = mountWorkspace({
  chats: () => chats,
  current,
  manageAgentProjects:async()=>{try{await (await loadAgent()).manage(true);}catch(e){errorNotice(e);}},
  owner,
  scope: () => owner() || 'guest',
  epoch: () => epoch,
  locked,
  route: routeTarget,
  local: live,
  community: (action,values,provider) => service.community(action,values,accountLife.signal,provider),
  openrouterFailure:(model,route)=>service?.openrouterFailure?.(model,route),
  localState: () => service?.label || 'Подключение',
  model: () => selectedModel,
  choose(id) {
    if(locked())return false;
    if(!owner()&&!isGuestGemma(id)){$('explorer').close();showSignup();return false;}
    if(owner()&&!canSelect(id,routeTarget()))return false;
    if(!owner()&&!isGuestGemma(id))return false;
    selectedModel = id;
    advisory();
    controls();
    return true;
  },
  name: () => session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || '',
  newChat,
  selectChat,
  find,
  hydrate: (rows) =>
    owner() ? hydrateChats(db, owner(), rows, accountLife.signal) : Promise.resolve(),
  reveal(index) {
    const rows = current()?.messages || [];
    const end = Math.min(rows.length, index + 12);
    following = false;
    renderMessages(false, end);
    requestAnimationFrame(() =>
      $('messages')
        .querySelectorAll('article')
        [index - Math.max(0, end - visibleMessages)]?.scrollIntoView({ block: 'center' }),
    );
  },
});
$('jumpLatest').onclick = () => {
  renderMessages(true);
};
start();
