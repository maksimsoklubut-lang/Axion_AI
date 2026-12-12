import {
  $,
  el,
  button,
  icon,
  installDialogs,
  closeDialog,
  preference,
  setPreference,
} from './ui.js';
import { dateGroup } from './data.js';
const mobile = matchMedia('(max-width:850px)');
let returnFocus;
export function side(open) {
  const layout = $('layout'),
    aside = $('sidebar'),
    overlay = mobile.matches;
  if (open && overlay) returnFocus = document.activeElement;
  layout.classList.toggle('side-open', open && overlay);
  layout.classList.toggle('side-closed', !open && !overlay);
  $('shade').hidden = !open || !overlay;
  aside.inert = !open;
  $('main').inert = open && overlay;
  $('openSide').setAttribute('aria-expanded', String(open));
  $('collapse').setAttribute('aria-expanded', String(open));
  if (overlay && open) {
    aside.setAttribute('role', 'dialog');
    aside.setAttribute('aria-modal', 'true');
    $('collapse').focus();
  } else {
    aside.removeAttribute('role');
    aside.removeAttribute('aria-modal');
  }
  if (!open && returnFocus?.isConnected && !aside.contains(returnFocus)) returnFocus.focus();
  if (!open) returnFocus = null;
}
export function settings(key = 'appearance') {
  $('prefs').dispatchEvent(new CustomEvent('workspace-settings',{detail:key}));
  document.querySelectorAll('[data-pane]').forEach((n) => (n.hidden = n.dataset.pane !== key));
  document
    .querySelectorAll('[data-section]')
    .forEach((b) => b.setAttribute('aria-current', String(b.dataset.section === key)));
  if (!$('prefs').open) $('prefs').showModal();
}
export function fitPrompt() {
  const input = $('prompt');
  input.style.height = 'auto';
  input.style.height =
    Math.min(input.scrollHeight, parseFloat(getComputedStyle(input).maxHeight)) + 'px';
}
export function installShell(actions) {
  installDialogs();
  $('openSide').onclick = () => side(true);
  $('shade').onclick = () => side(false);
  $('collapse').onclick = () => {
    side(false);
    $('openSide').focus();
  };
  const adapt = () => side(!mobile.matches);
  adapt();
  mobile.addEventListener('change', adapt);
  $('settings').onclick = () => settings();
  $('account').onclick = () => $('accountMenu').showModal();
  $('model').onclick = () => settings('intelligence');
  $('server').onclick = () => settings('advanced');
  $('categories').onclick = (e) => {
    const b = e.target.closest('[data-section]');
    if (b) settings(b.dataset.section);
  };
  $('dismiss').onclick = () => {
    $('notice').hidden = true;
  };
  for (const key of [
    'theme',
    'density',
    'motion',
    'font',
    'reduce',
    'numbers',
    'stream',
    'profile',
    'thinking',
    'search',
    'budget',
    'verify',
    'historyPage',
  ]) {
    const input = $(key),
      checkbox = input.type === 'checkbox',
      orig = checkbox ? input.checked : input.value;
    const saved = preference(key, String(orig));
    if (checkbox) input.checked = saved === 'true';
    else {
      input.value = saved;
      if (!input.value) input.value = orig;
    }
    function apply(save) {
      if (key === 'budget')
        input.value = String(
          Math.min(Number(input.max), Math.max(64, Math.floor(Number(input.value) || 32000))),
        );
      const value = checkbox ? String(input.checked) : input.value;
      if (save) setPreference(key, value);
      if (['theme', 'density', 'motion', 'font', 'reduce', 'numbers'].includes(key))
        document.documentElement.dataset[key] = value;
      if (key === 'historyPage' && save) actions.pageSize();
      if (key === 'profile') {
        $('composerProfile').value = value;
        $('composerProfile').parentElement.querySelector('span').textContent =
          input.selectedOptions[0].textContent;
      }
      if (key === 'thinking' || key === 'search') {
        $(key === 'search' ? 'prefSearch' : 'prefThinking').value = value;
        const label = input.parentElement.querySelector('span');
        const base = key === 'search' ? 'Поиск' : 'Мышление';
        label.textContent = value === 'off' ? base + ' выкл.' : base;
        input.parentElement.title = base + ' · ' + input.selectedOptions[0].textContent;
      }
    }
    input.onchange = () => apply(true);
    apply(false);
  }
  for (const [a, b] of [
    ['prefSearch', 'search'],
    ['prefThinking', 'thinking'],
    ['composerProfile', 'profile'],
  ])
    $(a).onchange = () => {
      $(b).value = $(a).value;
      $(b).dispatchEvent(new Event('change'));
    };
  $('prompt').addEventListener('input', () => {
    fitPrompt();
    actions.controls();
  });
  document.querySelectorAll('[data-prompt]').forEach(
    (b) =>
      (b.onclick = () => {
        if (!actions.locked()) {
          $('prompt').value = b.dataset.prompt;
          fitPrompt();
          actions.controls();
          $('prompt').focus();
        }
      }),
  );
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      !document.querySelector('dialog[open]') &&
      $('layout').classList.contains('side-open')
    ) {
      side(false);
      $('openSide').focus();
      return;
    }
    if (document.querySelector('dialog[open]') || e.isComposing || e.repeat || actions.locked())
      return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      actions.find();
    }
    if (e.altKey && e.code === 'KeyN') {
      e.preventDefault();
      actions.newChat();
    }
  });
  const key = $('findChat').querySelector('kbd');
  key.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  const viewport = window.visualViewport;
  const resize = () => {
    if (viewport && viewport.scale === 1) {
      document.documentElement.style.setProperty('--visual-height', viewport.height + 'px');
      if (document.activeElement === $('prompt') && !$('welcome').hidden)
        requestAnimationFrame(() => $('composer').scrollIntoView({ block: 'nearest' }));
    }
  };
  viewport?.addEventListener('resize', resize);
  resize();
}
export function closeMobileSide() {
  if (mobile.matches) side(false);
}
export function historyList(rows, active, organization, archive, loading, limit, more) {
  const list = $('chats'),
    frag = document.createDocumentFragment(),
    groups = new Map();
  const visible = rows.filter((c) => !!organization.get(c.id)?.archived === archive);
  $('historyTitle').textContent = archive ? 'Архив' : 'История чатов';
  $('archived').setAttribute('aria-pressed', String(archive));
  $('historyCount').textContent = visible.length || '';
  if (loading) {
    for (let i = 0; i < 3; i++) frag.append(el('div', 'skeleton'));
  } else if (!visible.length) {
    const empty = el('div', 'history-empty');
    empty.append(
      icon(archive ? 'archive' : 'chat'),
      el('p', '', archive ? 'Архив пуст.' : 'Здесь появятся ваши беседы.'),
    );
    frag.append(empty);
  } else {
    const sorted = visible
      .slice()
      .sort(
        (a, b) =>
          Number(!!organization.get(b.id)?.pinned) - Number(!!organization.get(a.id)?.pinned) ||
          (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0),
      );
    for (const chat of sorted.slice(0, limit)) {
      const group = organization.get(chat.id)?.pinned ? 'Закреплённые' : dateGroup(chat.updated_at);
      if (!groups.has(group)) {
        const groupNode = el('div');
        groupNode.append(el('div', 'date-label', group));
        frag.append(groupNode);
        groups.set(group, groupNode);
      }
      const row = el('div', 'chatrow' + (chat.id === active ? ' active' : ''));
      row.dataset.id = chat.id;
      const title = button(chat.title, null, 'chat-name');
      title.textContent = chat.title;
      if (chat.id === active) title.setAttribute('aria-current', 'page');
      const menu = button('Действия с чатом', 'dots');
      menu.dataset.menu = 'true';
      menu.setAttribute('aria-haspopup', 'dialog');
      row.append(title, menu);
      groups.get(group).append(row);
    }
    if (visible.length > limit) {
      const b = button('Показать ещё', null, 'earlier');
      b.textContent = 'Показать ещё';
      b.onclick = more;
      frag.append(b);
    }
  }
  list.replaceChildren(frag);
}
export function decision(title, description, label, value) {
  const dialog = $('actionDialog'),
    body = $('actionBody');
  $('actionTitle').textContent = title;
  body.replaceChildren();
  if (description) body.append(el('p', '', description));
  let input;
  if (value !== undefined) {
    input = el(title.includes('сообщение') ? 'textarea' : 'input');
    input.ariaLabel = title;
    input.value = value;
    body.append(input);
  }
  const row = el('div', 'button-row'),
    cancel = button('Отмена', null, 'secondary'),
    ok = button(label, null, 'primary');
  cancel.textContent = 'Отмена';
  ok.textContent = label;
  row.append(cancel, ok);
  body.append(row);
  return new Promise((resolve) => {
    let result = null;
    dialog.addEventListener('close', () => resolve(result), { once: true });
    const accept = () => {
      if (input && !input.value.trim()) return;
      result = input ? input.value.trim() : true;
      closeDialog(dialog);
    };
    cancel.onclick = () => closeDialog(dialog);
    ok.onclick = accept;
    if (input?.tagName === 'INPUT')
      input.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) accept();
      };
    dialog.showModal();
    (input || cancel).focus();
  });
}
