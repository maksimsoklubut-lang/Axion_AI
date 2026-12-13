import { $, esc, icon, icons, t, lang, db, auth, google, ok, toast, uid, size } from './common.js'
import { state as s, load, save, flush, identify, user, control, follow } from './store.js'
import {
  models,
  modes,
  title,
  button,
  item,
  close,
  modal,
  notify,
  ask,
  confirmDialog,
  hideMenu,
  menu,
  copy,
  markdown,
  download,
} from './ui.js'
import { paint } from './wave.js'
import { openStudio, readAttachment } from './studio.js'

const q = $('#question'),
  body = document.body,
  area = $('#conversation')
let current,
  projectId = null,
  temporary = false,
  files = [],
  web = false,
  active = null,
  editIndex = null,
  health,
  ready = false,
  loading = 0
const project = () => s.projects.find((p) => p.id === projectId)
const memory = () => s.memory.filter((m) => m.project === projectId)
const persist = () => {
  if (!temporary) save()
}
const label = {
  new: t('Новый чат', 'New chat'),
  search: t('Поиск чатов', 'Search chats'),
  library: t('Библиотека', 'Library'),
  settings: t('Настройки', 'Settings'),
  projects: t('Проекты', 'Projects'),
  recent: t('Недавние', 'Recents'),
  guest: t('Гость', 'Guest'),
  del: t('Удалить', 'Delete'),
  rename: t('Переименовать', 'Rename'),
  temp: t('Временный чат', 'Temporary chat'),
  add: t('Добавить', 'Add'),
  edit: t('Изменить', 'Edit'),
  send: t('Отправить', 'Send'),
  stop: t('Остановить', 'Stop'),
  save: t('Сохранить', 'Save'),
  profile: t('Аккаунт', 'Account'),
  offline: t('Сервер отключён', 'Server offline'),
  online: t('Сервер доступен', 'Server online'),
  setup: t('Нет подключения', 'Not connected'),
  research: t('Исследование', 'Research'),
  web: t('Поиск в интернете', 'Search the web'),
  attach: t('Прикрепить файлы', 'Attach files'),
  mem: t('Память', 'Memory'),
}
const statuses = {
  queued: t('В очереди', 'Queued'),
  running: t('Выполняется', 'Running'),
  paused: t('Приостановлено', 'Paused'),
  reconnect: t('Восстанавливаю связь', 'Reconnecting'),
  canceled: t('Остановлено', 'Stopped'),
  error: t('Ошибка', 'Error'),
  done: '',
}
const $id = (id) => document.getElementById(id)
function on(id, fn) {
  $id(id).onclick = (e) => {
    try {
      Promise.resolve(fn(e)).catch(notify)
    } catch (err) {
      notify(err)
    }
  }
}
function init() {
  for (const el of document.querySelectorAll('[data-i]'))
    el.innerHTML = icon(el.dataset.i, el.id === 'send' ? 22 : 20)
  for (const [id, str] of Object.entries({
    collapse: t('Скрыть панель', 'Hide sidebar'),
    expand: t('Показать панель', 'Show sidebar'),
    'quick-new': label.new,
    private: label.temp,
    attach: label.attach,
    web: label.web,
    mic: t('Голосовой ввод', 'Voice input'),
    send: label.send,
  }))
    title($id(id), str)
  $('#nav').innerHTML =
    item('square-pen', label.new, 'new') +
    item('search', label.search, 'search') +
    item('images', label.library, 'library') +
    item('panels-top-left', 'Canvas', 'studio')
  $('#new').innerHTML += '<kbd>⌘ K</kbd>'
  if (!/Mac/.test(navigator.platform)) $('#new kbd').textContent = 'Ctrl K'
  on('collapse', () => {
    body.classList.remove('drawer')
    if (innerWidth > 800) body.classList.add('collapsed')
  })
  on('expand', () => {
    body.classList.remove('collapsed')
    body.classList.add('drawer')
  })
  on('veil', () => body.classList.remove('drawer'))
  on('new', () => openChat())
  on('quick-new', () => openChat())
  on('private', () => {
    if (temporary) openChat()
    else
      confirmDialog(
        t(
          'Чат не попадёт в историю и не использует память. Сервер временно обработает сообщения в очереди. Закрытие чата очистит локальную копию.',
          'No saved history or memory. Messages pass through a temporary server queue. Leaving clears the local copy.',
        ),
        () => openChat(null, null, true),
        label.temp,
      )
  })
  on('model', () => select('model', models))
  on('mode', () => select('mode', modes))
  on('search', search)
  on('library', library)
  on('studio', () => studio())
  on('web', () => {
    if (s.mode === 'research') s.mode = 'auto'
    else web = !web
    toolbar()
    persist()
    if (web) searchNotice()
  })
  on('network', server)
  on('attach', () => $('#upload').click())
  $('#upload').onchange = async (e) => {
    const batch = [...e.target.files]
    e.target.value = ''
    await attach(batch)
  }
  on('send', () => (active ? command('cancel') : send()))
  on('pause', () => command(active.status === 'paused' ? 'resume' : 'pause'))
  on('mic', voice)
  q.oninput = resize
  q.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer:coarse)').matches) {
      e.preventDefault()
      if (!active) send().catch(notify)
    }
  }
  q.onpaste = (e) => {
    if (e.clipboardData.files.length) {
      e.preventDefault()
      attach([...e.clipboardData.files])
    }
  }
  body.ondragover = (e) => e.preventDefault()
  body.ondrop = (e) => {
    e.preventDefault()
    if (!$('dialog[open]')) attach([...e.dataTransfer.files])
  }
  window.addEventListener('keydown', (e) => {
    if ($('dialog[open]')) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      openChat()
    }
    if (e.key === 'Escape') {
      hideMenu()
      body.classList.remove('drawer')
      if (editIndex !== null) resetInput()
    }
  })
  window.addEventListener('axion-edit', ({ detail }) => {
    q.value = detail.prompt
    files = [{ name: detail.name, text: detail.text }]
    resize()
    toolbar()
    q.focus()
  })
  const ideas = [
    [
      'telescope',
      label.research,
      () => {
        s.mode = 'research'
        web = false
        toolbar()
        q.focus()
        searchNotice()
      },
    ],
    [
      'code-xml',
      t('Написать код', 'Write code'),
      () => promptStart(t('Напиши код для ', 'Write code for ')),
    ],
    [
      'pen-line',
      t('Создать текст', 'Draft text'),
      () => promptStart(t('Помоги написать ', 'Help me write ')),
    ],
    ['chart-no-axes-column', t('Анализ файлов', 'Analyze files'), () => $('#upload').click()],
  ]
  $('#ideas').innerHTML = ideas
    .map(([i, str], j) => '<button id="idea' + j + '">' + icon(i, 16) + str + '</button>')
    .join('')
  ideas.forEach((v, j) => on('idea' + j, v[2]))
  $('footer').textContent = t(
    'Axion AI может ошибаться. Проверяйте важную информацию.',
    'Axion AI can make mistakes. Check important information.',
  )
  new ResizeObserver(() => paint($('#wave'))).observe($('#wave'))
}
function searchNotice() {
  toast(
    t(
      'Поиск передаёт фрагмент запроса в DuckDuckGo или Википедию. Не вводите секретные данные.',
      'Search sends part of the prompt to DuckDuckGo or Wikipedia. Avoid sharing sensitive data.',
    ),
  )
}
function promptStart(v) {
  q.value = v
  resize()
  q.focus()
}
function resize() {
  q.style.height = 'auto'
  q.style.height = q.scrollHeight + 'px'
}
function select(key, opts) {
  menu(
    $id(key),
    Object.entries(opts).map(([v, [name, i, sub]]) => [
      i,
      name,
      () => {
        s[key] = v
        toolbar()
        if (key === 'mode' && v === 'research') {
          web = false
          searchNotice()
        }
        persist()
      },
      v,
      sub,
    ]),
    s[key],
  )
}
function toolbar() {
  $('#model').innerHTML = esc(models[s.model][0]) + icon('chevron-down', 16)
  const [name, i] = modes[s.mode]
  $('#mode').innerHTML = icon(i, 16) + '<span>' + name + '</span>' + icon('chevron-down', 14)
  title($('#mode'), t('Режим работы', 'Reasoning mode'))
  $('#private').classList.toggle('active', temporary)
  $('#web').classList.toggle('active', web || s.mode === 'research')
  title($('#web'), web || s.mode === 'research' ? t('Выключить поиск', 'Disable web search') : label.web)
  $('#send').innerHTML = icon(active ? 'square' : editIndex !== null ? 'check' : 'arrow-up', 22)
  title($('#send'), active ? label.stop : label.send)
  $('#pause').hidden = !active || !['running', 'paused'].includes(active.status)
  title($('#pause'), active?.status === 'paused' ? t('Продолжить', 'Resume') : t('Пауза', 'Pause'))
  $('#pause').innerHTML = icon(active?.status === 'paused' ? 'play' : 'pause')
  q.placeholder = active
    ? t('Готовлю ответ…', 'Working…')
    : s.mode === 'research'
      ? t('Что исследовать?', 'What should I research?')
      : t('Спросите Axion AI…', 'Ask Axion AI…')
  $('#attachments').innerHTML = ''
  files.forEach((f, j) =>
    chip($('#attachments'), f, () => {
      files.splice(j, 1)
      toolbar()
    }),
  )
  const p = project()
  $('#project-label').innerHTML =
    (p
      ? '<button id="details">' +
        icon('folder', 15) +
        esc(p.name) +
        '</button>' +
        button('x', t('Выйти из проекта', 'Leave project'), 'id="leave"')
      : '') +
    (editIndex !== null
      ? '<button id="reset">' + icon('x', 15) + t('Отменить правку', 'Discard edit') + '</button>'
      : '')
  if (p) {
    on('details', () => projectDialog(p))
    on('leave', () => openChat())
  }
  if (editIndex !== null) on('reset', resetInput)
  icons()
}
function resetInput() {
  files = []
  editIndex = null
  q.value = ''
  resize()
  toolbar()
}
function openChat(chat = null, pid = null, temp = false) {
  if ((active || send.pending) && active?.chat !== chat && temporary) {
    toast(t('Остановите временный чат перед выходом', 'Stop the temporary chat before leaving'))
    return
  }
  close()
  body.classList.remove('drawer')
  current = chat
  projectId = chat?.project ?? pid
  temporary = temp
  $('#main').classList.toggle('chat', !!current)
  area.hidden = !current
  $('h1').textContent = temporary
    ? label.temp
    : project()?.name || t('Чем могу помочь?', 'How can I help?')
  document.title = (chat ? chat.title + ' · ' : '') + 'Axion AI'
  resetInput()
  side()
  render(true)
}
function side() {
  const account = user && !user.is_anonymous ? user.email : label.guest
  $('#account').innerHTML =
    '<button id="profile"><span class="avatar">' +
    icon('user-round', 18) +
    '</span><span class="stack"><span class="cut">' +
    esc(account) +
    '</span><small>' +
    (!db
      ? t('Локальный режим', 'Local mode')
      : user && !user.is_anonymous
        ? label.profile
        : t('Войти', 'Sign in')) +
    '</small></span></button>' +
    button('settings-2', label.settings, 'id="settings"')
  on('settings', settings)
  on('profile', profile)
  $('#projects').innerHTML =
    '<div class="section">' +
    label.projects +
    button('plus', t('Создать проект', 'Create project'), 'id="addProject"') +
    '</div>'
  on('addProject', () => projectDialog())
  if (!s.projects.length) {
    $('#projects').innerHTML +=
      '<div class="sideitem"><button id="createProject">' +
      icon('folder-plus') +
      t('Новый проект', 'New project') +
      '</button></div>'
    on('addProject', () => projectDialog())
    on('createProject', () => projectDialog())
  }
  s.projects.forEach((p) =>
    sideItem(
      $('#projects'),
      p.name,
      p.id === projectId,
      'folder',
      () => openChat(null, p.id),
      (b) =>
        menu(b, [
          ['settings-2', label.edit, () => projectDialog(p)],
          ['trash-2', label.del, () => removeProject(p)],
        ]),
    ),
  )
  const chats = s.chats
    .filter((c) => !projectId || c.project === projectId)
    .sort((a, b) => Number(b.pin) - Number(a.pin) || b.at - a.at)
  $('#recent').innerHTML =
    '<div class="section">' +
    label.recent +
    '</div>' +
    (!chats.length ? '<div class="empty">' + t('Пока нет чатов', 'No chats yet') + '</div>' : '')
  chats.forEach((c) =>
    sideItem(
      $('#recent'),
      c.title,
      c === current,
      c.pin ? 'pin' : active?.chat === c ? 'loader' : '',
      () => openChat(c),
      (b) => chatMenu(b, c),
    ),
  )
  icons()
}
function sideItem(parent, name, selected, i, fn, more) {
  const row = document.createElement('div')
  row.className = 'sideitem' + (selected ? ' current' : '')
  row.innerHTML =
    '<button>' +
    (i ? icon(i, 17) : '') +
    '<span class="cut">' +
    esc(name) +
    '</span></button>' +
    button('ellipsis', t('Дополнительно', 'More'))
  row.firstChild.onclick = fn
  row.lastChild.onclick = () => more(row.lastChild)
  parent.append(row)
}
function chatMenu(anchor, c) {
  menu(anchor, [
    [
      'pencil',
      label.rename,
      () =>
        ask(label.rename, c.title, (name) => {
          c.title = name
          side()
          save()
        }),
    ],
    [
      'pin',
      c.pin ? t('Открепить', 'Unpin') : t('Закрепить', 'Pin'),
      () => {
        c.pin = !c.pin
        side()
        save()
      },
    ],
    [
      'download',
      t('Скачать', 'Download'),
      () =>
        download(
          c.messages.map((m) => '## ' + m.role + '\n\n' + m.content).join('\n\n'),
          c.title + '.md',
        ),
    ],
    [
      'trash-2',
      label.del,
      () => {
        if (active?.chat === c) return toast(t('Сначала остановите ответ', 'Stop the response first'))
        confirmDialog(t('Удалить чат?', 'Delete chat?'), () => {
          s.chats = s.chats.filter((x) => x !== c)
          if (current === c) openChat()
          else side()
          save()
        })
      },
    ],
  ])
}
function search() {
  modal(
    label.search,
    '<input type="search" id="query" placeholder="' + label.search + '"><div id="results"></div>',
  )
  const update = () => {
    const v = $('#query').value.toLowerCase(),
      out = $('#results')
    out.innerHTML = ''
    s.chats
      .filter((c) =>
        [c.title, ...c.messages.map((m) => m.content)].some((str) => str.toLowerCase().includes(v)),
      )
      .forEach((c) => {
        const b = document.createElement('button')
        b.className = 'listbtn'
        b.innerHTML = icon('message-square') + '<span class="cut">' + esc(c.title) + '</span>'
        b.onclick = () => openChat(c)
        out.append(b)
      })
    if (!out.children.length) out.innerHTML = '<p>' + t('Ничего не найдено', 'Nothing found') + '</p>'
    icons()
  }
  $('#query').oninput = update
  update()
}
async function attach(batch, target = files, refresh = toolbar) {
  loading++
  try {
    for (const file of batch) {
      const f = await readAttachment(file, lang)
      if (target.length >= 32 || size([...target, f]) > 3500000)
        throw Error(t('Слишком много данных для запроса', 'Request size limit reached'))
      if (f.image && target.filter((x) => x.image).length >= 3)
        throw Error(t('До трёх изображений', 'Up to three images'))
      target.push(f)
      refresh()
    }
  } catch (e) {
    notify(e)
  } finally {
    loading--
  }
}
function chip(box, f, remove, edit) {
  const row = document.createElement('span')
  row.className = 'chip'
  const image = /^data:image\/(jpeg|png|webp);base64,/.test(f.image)
  row.innerHTML =
    '<button>' +
    (image ? '<img alt="" src="' + esc(f.image) + '">' : icon('file-text', 15)) +
    '<span class="cut">' +
    esc(f.name) +
    '</span></button>' +
    (remove ? button('x', label.del) : '')
  row.firstChild.onclick = () => {
    if (image) modal(f.name, '<img alt="" class="preview" src="' + esc(f.image) + '">')
    else studio(f, edit)
  }
  if (remove) row.lastChild.onclick = remove
  box.append(row)
}
function projectDialog(p) {
  const draft = structuredClone(p || { id: uid(), name: '', instructions: '', files: [] })
  modal(
    p ? label.edit : t('Создать проект', 'New project'),
    '<form id="projectForm"><input type="text" id="pname" required maxlength="70" placeholder="' +
      t('Название проекта', 'Project name') +
      '" value="' +
      esc(draft.name) +
      '"><label>' +
      t('Инструкции для ИИ', 'AI instructions') +
      '</label><textarea id="instructions" maxlength="8000">' +
      esc(draft.instructions) +
      '</textarea><div class="chips" id="pfiles"></div><div class="row"><input type="file" id="pUpload" hidden multiple><button id="pAdd" type="button">' +
      icon('paperclip') +
      label.attach +
      '</button><div class="spacer"></div><button class="primary">' +
      label.save +
      '</button></div></form>',
  )
  function draw() {
    $('#pfiles').innerHTML = ''
    draft.files.forEach((f, j) =>
      chip($('#pfiles'), f, () => {
        draft.files.splice(j, 1)
        draw()
      }),
    )
    $('#pfiles')
      .querySelectorAll('button')
      .forEach((b) => (b.type = 'button'))
    icons()
  }
  draw()
  on('pAdd', () => $('#pUpload').click())
  $('#pUpload').onchange = (e) => attach([...e.target.files], draft.files, draw)
  $('#projectForm').onsubmit = (e) => {
    e.preventDefault()
    draft.name = $('#pname').value.trim()
    draft.instructions = $('#instructions').value
    if (!draft.name || loading) return
    if (p) Object.assign(p, draft)
    else s.projects.unshift(draft)
    save()
    openChat(p && current?.project === p.id ? current : null, draft.id)
  }
}
function removeProject(p) {
  if (active?.chat.project === p.id)
    return toast(t('Сначала остановите ответ', 'Stop the response first'))
  confirmDialog(
    t(
      'Удалить проект вместе с его файлами, памятью и чатами?',
      'Delete this project, its files, memories and chats?',
    ),
    () => {
      for (const key of ['docs', 'chats', 'memory']) s[key] = s[key].filter((x) => x.project !== p.id)
      s.projects = s.projects.filter((x) => x.id !== p.id)
      if (projectId === p.id) openChat()
      else side()
      save()
    },
  )
}
function studio(file, existing) {
  close()
  body.classList.remove('drawer')
  const pid = projectId,
    isTemp = temporary
  openStudio(
    file || { name: 'document.md', text: '' },
    async (out) => {
      if (isTemp) {
        toast(
          t(
            'Временный чат. Для сохранения скачайте файл.',
            'Temporary chat. Download the file to keep it.',
          ),
        )
        return false
      }
      if (existing) Object.assign(existing, out)
      else {
        existing = { ...out, id: uid(), project: pid }
        s.docs.unshift(existing)
      }
      await flush()
    },
    lang,
  )
}
async function archive(list) {
  const { zipSync, strToU8 } = await import('./vendor/studio/fflate.js')
  const parts = Object.create(null)
  for (const f of list) {
    if (typeof f.text !== 'string') continue
    const name = f.name
      .replace(/[^\p{L}\p{N}_. -]/gu, '_')
      .replace(/^\.+/, '')
      .slice(0, 160)
    if (!name || ['__proto__', 'constructor', 'prototype'].includes(name)) continue
    let safe = name,
      n = 2
    while (Object.hasOwn(parts, safe)) safe = n++ + '-' + name
    parts[safe] = strToU8(f.text)
  }
  if (!Object.keys(parts).length) throw Error(t('Нет файлов', 'No files'))
  download(zipSync(parts), 'Axion.zip')
}
function library() {
  modal(
    label.library,
    item('file-plus', t('Новый документ', 'New document'), 'newDoc') + '<div id="docs"></div>',
  )
  on('newDoc', () => studio())
  const docs = $('#docs')
  for (const d of s.docs.filter((d) => d.project === projectId))
    sideItem(
      docs,
      d.name,
      false,
      'file',
      () => studio(d, d),
      () =>
        confirmDialog(t('Удалить документ?', 'Delete document?'), () => {
          s.docs = s.docs.filter((x) => x !== d)
          save()
          library()
        }),
    )
  for (const f of [
    ...(project()?.files || []),
    ...s.chats
      .filter((c) => c.project === projectId)
      .flatMap((c) => c.messages.flatMap((m) => m.files || [])),
  ])
    chip(docs, f)
  const saved = s.docs.filter((d) => d.project === projectId)
  if (saved.length > 1) {
    docs.insertAdjacentHTML(
      'beforebegin',
      item('file-archive', t('Выгрузить документы в ZIP', 'Download documents in ZIP'), 'zipDocs'),
    )
    on('zipDocs', () => archive(saved))
  }
  if (!docs.children.length)
    docs.innerHTML =
      '<p>' +
      t(
        'Здесь появятся вложения, файлы ИИ и документы Canvas.',
        'Your attachments, generated files and Canvas documents will appear here.',
      ) +
      '</p>'
  icons()
}
function settings() {
  const pref = s.prefs
  const toggle = (id, name) =>
    '<label>' +
    name +
    '<input type="checkbox" id="' +
    id +
    '" ' +
    (pref[id] ? 'checked' : '') +
    '></label>'
  modal(
    label.settings,
    '<label>' +
      t('Тема', 'Theme') +
      '<select id="theme"><option value="dark">' +
      t('Тёмная', 'Dark') +
      '</option><option value="light">' +
      t('Светлая', 'Light') +
      '</option></select></label><label>' +
      t('Язык', 'Language') +
      '<select id="lang"><option value="">Auto</option><option value="ru">Русский</option><option value="en">English</option></select></label><hr>' +
      toggle('agents', t('Субагенты Axion 1.5 Pro', 'Axion 1.5 Pro subagents')) +
      toggle('memory', t('Долгосрочная память', 'Long-term memory')) +
      toggle('python', t('Python во внешней песочнице', 'External Python sandbox')) +
      '<small>' +
      t(
        'Требуется отдельная настройка сервера. Код будет передан провайдеру песочницы.',
        'Requires server setup. Code is shared with the sandbox provider.',
      ) +
      '</small><label>' +
      t('Температура', 'Temperature') +
      ' <span id="temp">' +
      pref.temperature +
      '</span><input id="tempRange" type="range" min="0" max="1.5" step="0.1" value="' +
      Number(pref.temperature) +
      '"></label><hr>' +
      item('brain', label.mem, 'memoryList') +
      item('download', t('Скачать свои данные', 'Export data'), 'export') +
      item('user-round', label.profile, 'myAccount'),
  )
  $('#theme').value = document.documentElement.dataset.theme
  $('#theme').onchange = (e) => {
    document.documentElement.dataset.theme = localStorage.axionTheme = e.target.value
    paint($('#wave'))
  }
  $('#lang').value = localStorage.axionLang || ''
  $('#lang').onchange = async (e) => {
    if (active) {
      notify(t('Дождитесь завершения ответа', 'Wait for the response'))
      return
    }
    localStorage.axionLang = e.target.value
    await settle()
    location.reload()
  }
  for (const k of ['agents', 'memory', 'python'])
    $id(k).onchange = (e) => {
      pref[k] = e.target.checked
      save()
    }
  $('#tempRange').oninput = (e) => {
    $('#temp').textContent = pref.temperature = Number(e.target.value)
    save()
  }
  on('memoryList', memories)
  on('myAccount', profile)
  on('export', () => download(JSON.stringify(s, null, 2), 'axion.json'))
}
function memories() {
  modal(
    label.mem,
    item('plus', label.add, 'addMem') +
      '<p>' +
      esc(project()?.name || t('Личные чаты', 'Personal chats')) +
      '</p><div id="memList"></div>',
  )
  on('addMem', () =>
    ask(
      label.add,
      '',
      (v) => {
        s.memory.push({ text: v, project: projectId })
        save()
        memories()
      },
      true,
    ),
  )
  for (const m of memory()) {
    const row = document.createElement('div')
    row.className = 'row'
    row.innerHTML =
      '<span style="flex:1;overflow-wrap:anywhere">' +
      esc(m.text) +
      '</span>' +
      button('pencil', label.edit) +
      button('trash-2', label.del)
    row.children[1].onclick = () =>
      ask(
        label.edit,
        m.text,
        (v) => {
          m.text = v
          save()
          memories()
        },
        true,
      )
    row.children[2].onclick = () => {
      s.memory = s.memory.filter((x) => x !== m)
      save()
      memories()
    }
    $('#memList').append(row)
  }
  icons()
}
async function settle() {
  if (s.chats.length || s.docs.length || s.projects.length || s.memory.length || user || !db)
    await flush()
}
function profile() {
  if (!db) return server()
  const guest = !user || user.is_anonymous
  modal(
    label.profile,
    '<p>' +
      esc(user?.email || label.guest) +
      '</p>' +
      (user ? '<small>ID · ' + esc(user.id) + '</small>' : '') +
      (guest
        ? '<p>' +
          t(
            'Гостевая история привязана к этому браузеру. Вход в существующий аккаунт откроет его отдельную историю.',
            'Guest history is tied to this browser. Signing in to an existing account opens its separate history.',
          ) +
          '</p>' +
          (user
            ? item('link', t('Привязать новый Google-аккаунт', 'Link a new Google account'), 'link')
            : '') +
          item('log-in', t('Войти через Google', 'Sign in with Google'), 'login')
        : item('log-out', t('Выйти', 'Sign out'), 'logout') +
          '<p><a href="./admin/">' +
          t('Администрирование', 'Administration') +
          '</a></p>'),
  )
  const enter = async (link) => {
    if (active) throw Error(t('Остановите генерацию', 'Stop generation first'))
    await settle()
    await google(link)
  }
  if (guest) {
    on('login', () =>
      user
        ? confirmDialog(
            t(
              'Гостевая история не будет перенесена. Продолжить?',
              'Guest history will not transfer. Continue?',
            ),
            () => enter(false).catch(notify),
            t('Войти', 'Sign in'),
          )
        : enter(false),
    )
    if (user) on('link', () => enter(true))
  } else
    on('logout', async () => {
      if (active) throw Error(t('Остановите генерацию', 'Stop generation first'))
      await settle()
      await ok(db.auth.signOut({ scope: 'local' }))
      location.reload()
    })
}
async function check() {
  try {
    health = db ? await ok(db.rpc('availability')) : null
  } catch {
    health = null
  }
  const online = health?.online && health.enabled
  const text = !db ? label.setup : online ? label.online : label.offline
  $('#network').innerHTML = '<span class="dot ' + (online ? 'online' : '') + '"></span>' + text
  title($('#network'), text)
  return online
}
function server() {
  modal(
    !db ? label.setup : health?.online && health.enabled ? label.online : label.offline,
    !db
      ? '<p>' +
          t(
            'Это локальная версия. Для ответов ИИ укажите URL и публичный ключ Supabase в config.js, примените setup.sql и запустите Axion-AI.ipynb в Kaggle. Инструкция есть в INSTALL_RU.md.',
            'Local version. To connect AI, set your Supabase URL and publishable key in config.js, run setup.sql and start Axion-AI.ipynb in Kaggle. See INSTALL_RU.md.',
          ) +
          '</p><p>' +
          t(
            'Canvas, проекты и работа с файлами доступны без сервера.',
            'Canvas, projects and files work without a server.',
          ) +
          '</p>'
      : '<p>' +
          (!health
            ? t(
                'Нет связи с базой. Проверьте конфигурацию.',
                'Database unavailable. Check your configuration.',
              )
            : !health.enabled
              ? t(
                  'Администратор приостановил приём запросов.',
                  'Requests are paused by the administrator.',
                )
              : !health.online
                ? t(
                    'Нет сигнала из Kaggle. Запустите ячейку run_worker и дождитесь загрузки обеих моделей.',
                    'No signal from Kaggle. Start run_worker and wait for both models to load.',
                  )
                : t('В очереди · ', 'Queued · ') + health.queue) +
          '</p>' +
          item('refresh-cw', t('Проверить ещё раз', 'Check again'), 'retry'),
  )
  if (db)
    on('retry', async () => {
      await check()
      server()
    })
}
function voice() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!Speech)
    return toast(
      t('Браузер не поддерживает распознавание речи', 'Speech recognition unavailable in this browser'),
    )
  if (voice.engine) {
    voice.engine.stop()
    return
  }
  const rec = (voice.engine = new Speech())
  rec.lang = lang === 'ru' ? 'ru-RU' : 'en-US'
  rec.onresult = (e) => {
    q.value += (q.value ? ' ' : '') + e.results[0][0].transcript
    resize()
  }
  rec.onend = () => {
    $('#mic').classList.remove('active')
    voice.engine = null
  }
  rec.onerror = () =>
    toast(
      t(
        'Не удалось распознать речь. Проверьте микрофон.',
        'Speech recognition failed. Check microphone permissions.',
      ),
    )
  rec.start()
  $('#mic').classList.add('active')
}
function speak(str) {
  if (!window.speechSynthesis) return toast(t('Озвучивание недоступно', 'Speech unavailable'))
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel()
    return
  }
  const speech = new SpeechSynthesisUtterance(str)
  speech.lang = /[а-яё]/i.test(str) ? 'ru-RU' : 'en-US'
  speechSynthesis.speak(speech)
}
function message(m, j) {
  const el = document.createElement('article')
  const mine = m.role === 'user',
    busy = active?.message === m
  el.className = 'message ' + (mine ? 'user' : 'assistant')
  if (!mine)
    el.innerHTML =
      '<div class="by"><img width="23" src="./logo.svg" alt="">' +
      esc(models[m.model]?.[0] || 'Axion AI') +
      (busy ? '<small>' + esc(statuses[active.status]) + '</small>' : '') +
      '</div>'
  const add = (cls) => {
    const box = document.createElement('div')
    box.className = cls
    el.append(box)
    return box
  }
  if (m.trace?.length) {
    const trace = add('trace')
    trace.innerHTML =
      '<details><summary>' +
      esc(busy ? m.trace.at(-1) : t('Действия', 'Actions') + ' · ' + m.trace.length) +
      '</summary>' +
      m.trace.map((x) => '<div>' + esc(x) + '</div>').join('') +
      '</details>'
  }
  if (m.files?.length) {
    const box = add('chips')
    for (const f of m.files) chip(box, f)
  }
  const content = add('content')
  if (mine || busy) {
    content.textContent = busy ? (active.visibleContent ?? m.content) : m.content
    content.style.whiteSpace = 'pre-wrap'
  } else {
    try {
      markdown(content, m.content, (f) => studio(f))
    } catch {
      content.textContent = m.content
    }
  }
  if (m.error) add('small').textContent = m.error
  if (m.sources?.length) {
    const box = add('chips')
    for (const [j, { url, title }] of m.sources.entries())
      if (/^https:\/\//.test(url))
        box.insertAdjacentHTML(
          'beforeend',
          '<a class="source cut" target="_blank" rel="noopener noreferrer" href="' +
            esc(url) +
            '">[' +
            (j + 1) +
            '] ' +
            esc(title || url) +
            '</a>',
        )
  }
  if (!busy) {
    const actions = add('actions')
    function action(i, str, fn) {
      actions.insertAdjacentHTML('beforeend', button(i, str))
      actions.lastChild.onclick = fn
    }
    if (!mine && m.files?.length > 1)
      action('file-archive', t('Скачать все файлы в ZIP', 'Download all files as ZIP'), () =>
        archive(m.files).catch(notify),
      )
    if (m.content) action('copy', t('Копировать', 'Copy'), () => copy(m.content))
    if (mine)
      action('pencil', label.edit, () => {
        editIndex = j
        files = [...(m.files || [])]
        promptStart(m.content)
        toolbar()
      })
    else {
      action('refresh-cw', t('Повторить с другой моделью', 'Regenerate with model'), (e) =>
        menu(
          e.currentTarget,
          ['pro', 'mini', 'auto'].map((k) => [
            models[k][1],
            models[k][0],
            () => {
              s.model = k
              toolbar()
              send(j - 1).catch(notify)
            },
          ]),
        ),
      )
      if (m.content) {
        action('volume-2', t('Прочитать вслух', 'Read aloud'), () => speak(m.content))
        action('panels-top-left', t('Открыть в Canvas или скачать', 'Open in Canvas or export'), () =>
          studio({ name: 'Axion.md', text: m.content }),
        )
      }
      if (m.memory && !temporary && s.prefs.memory)
        action('brain', t('Сохранить в память', 'Save to memory'), () =>
          ask(
            label.mem,
            m.memory,
            (v) => {
              s.memory.push({ text: v, project: projectId })
              delete m.memory
              save()
              render()
            },
            true,
          ),
        )
    }
  }
  return el
}
function render(scroll = false, last = false) {
  const box = $('#messages'),
    msgs = current?.messages || []
  const tail = area.scrollHeight - area.scrollTop - area.clientHeight < 110
  if (last && box.lastChild && box.childElementCount === msgs.length) {
    const open = box.lastChild.querySelector('details')?.open
    box.lastChild.replaceWith(message(msgs.at(-1), msgs.length - 1))
    if (open && box.lastChild.querySelector('details')) box.lastChild.querySelector('details').open = true
  } else box.replaceChildren(...msgs.map(message))
  icons()
  if (scroll || tail) area.scrollTop = area.scrollHeight
}
async function command(action) {
  if (!active?.id) return
  const prev = active
  // The server may have finished while the last characters are still being displayed.
  if (action === 'cancel' && ['done', 'error', 'canceled'].includes(prev.status)) {
    prev.finishTyping?.()
    return
  }
  const status = await control(prev.id, action)
  if (active === prev) {
    active.status = status
    toolbar()
    if (current === prev.chat) render(false, true)
  }
}
function payload(chat, msgs) {
  const p = project()
  const context = []
  if (!temporary) {
    if (s.prefs.memory)
      context.push(
        'Saved preferences: ' +
          memory()
            .map((m) => m.text)
            .join('\n'),
      )
    if (p) {
      context.push('Project instructions: ' + p.instructions)
      for (const c of s.chats
        .filter((c) => c !== chat && c.project === p.id)
        .sort((a, b) => b.at - a.at)
        .slice(0, 4))
        context.push(
          c.title +
            ' · ' +
            c.messages
              .slice(-2)
              .map((m) => m.content.slice(-900))
              .join('\n'),
        )
    }
  }
  const bundle = new Map()
  for (const f of [
    ...(p?.files || []),
    ...msgs.flatMap((m) => (m.files || []).filter((f) => !f.image)),
    ...(msgs.at(-1).files || []),
  ])
    bundle.set(f.name, f)
  const included = [...bundle.values()]
  if (included.length > 32 || included.filter((f) => f.image).length > 3)
    throw Error(
      t('Лимит 32 файла, включая до трёх изображений', 'Limit of 32 files including up to three images'),
    )
  if (s.model === 'mini' && included.some((f) => f.image))
    throw Error(t('Выберите Axion 1.5 Pro для изображений', 'Select Axion 1.5 Pro for images'))
  const body = {
    model: s.model,
    mode: s.mode,
    lang,
    web,
    agents: s.prefs.agents,
    memory: !temporary && s.prefs.memory,
    python: s.prefs.python,
    temperature: s.prefs.temperature,
    files: included,
    context: context.join('\n'),
    messages: msgs
      .filter((m) => m.content)
      .slice(-999)
      .map(({ role, content }) => ({ role, content })),
  }
  if (size(body) > 3990000)
    throw Error(
      t(
        'Запрос превышает лимит 4 МБ. Начните новый чат или уменьшите вложения.',
        'Request exceeds 4 MB. Start a new chat or reduce attachments.',
      ),
    )
  return body
}
async function send(index) {
  if (!ready)
    return toast(
      t(
        'Хранилище ещё не готово. Проверьте конфигурацию Supabase и перезагрузите страницу.',
        'Storage is not ready. Check Supabase configuration and reload.',
      ),
    )
  if (active || send.pending) return
  const edit = index ?? editIndex
  const input =
    index !== undefined
      ? current.messages[index]
      : {
          role: 'user',
          content:
            q.value.trim() ||
            (files.length ? t('Проанализируй вложения', 'Analyze the attachments') : ''),
          files: [...files],
        }
  if (!input.content) return q.focus()
  if (loading) return toast(t('Дождитесь загрузки файлов', 'Wait for file uploads'))
  if (!db) return server()
  if (
    edit !== null &&
    edit < current.messages.length - 1 &&
    !window.confirm(
      t(
        'Заменить этот ответ и все последующие сообщения?',
        'Replace this reply and all subsequent messages?',
      ),
    )
  )
    return
  const origin = current
  const chat = current || {
    id: uid(),
    title: input.content.slice(0, 64),
    pin: false,
    project: projectId,
    messages: [],
  }
  const msgs = [...chat.messages.slice(0, edit ?? chat.messages.length), input]
  const data = payload(chat, msgs)
  const wasTemp = temporary
  send.pending = true
  $('#send').disabled = true
  try {
    if (!(await check())) return server()
    await identify()
    if (origin !== current || wasTemp !== temporary) return
    const id = await ok(db.rpc('enqueue', { payload: data }))
    const answer = { role: 'assistant', content: '', model: data.model, job: id }
    chat.messages = [...msgs, answer]
    chat.at = Date.now()
    if (!wasTemp && !s.chats.includes(chat)) s.chats.unshift(chat)
    active = { chat, message: answer, id, status: 'queued', temp: wasTemp }
    openChat(chat, chat.project, wasTemp)
    if (!wasTemp) await flush().catch(notify)
    monitor(active)
  } catch (e) {
    const errors = {
      busy: t('Уже есть активная задача', 'A task is already running'),
      queue_full: t('Очередь заполнена', 'Queue full'),
      rate_limit: t(
        'Слишком много запросов. Повторите через минуту.',
        'Too many requests. Retry in a minute.',
      ),
    }
    notify(errors[e.message] || e)
  } finally {
    send.pending = false
    $('#send').disabled = false
  }
}
async function monitor(job) {
  const m = job.message
  Object.assign(m, { trace: [], sources: [], content: '', files: [] })
  // Keep the complete server response for persistence; animate only its presentation.
  job.visibleContent = ''
  let renderFrame = null,
    typingFrame = null,
    drained,
    skipTyping = false,
    segmentedText,
    segments
  const segmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null
  function display(next) {
    const previous = job.visibleContent
    if (previous === next) return
    job.visibleContent = next
    if (current !== job.chat) return
    const box = $('#messages')
    const node = box.lastElementChild?.querySelector('.content')
    if (!node || box.childElementCount !== job.chat.messages.length) {
      refresh()
      return
    }
    const tail = area.scrollHeight - area.scrollTop - area.clientHeight < 110
    if (next.startsWith(previous) && node.childNodes.length === 1 &&
        node.firstChild.nodeType === 3 && node.firstChild.data === previous)
      node.firstChild.appendData(next.slice(previous.length))
    else node.textContent = next
    if (tail) area.scrollTop = area.scrollHeight
  }
  function settle() {
    if (job.visibleContent === m.content && drained) {
      const resolve = drained
      drained = null
      resolve()
    }
  }
  function revealAll() {
    if (typingFrame !== null) cancelAnimationFrame(typingFrame)
    typingFrame = null
    display(m.content)
    settle()
  }
  job.finishTyping = () => {
    skipTyping = true
    revealAll()
  }
  function scheduleTyping() {
    if (skipTyping || document.hidden || current !== job.chat) {
      revealAll()
      return
    }
    if (job.visibleContent === m.content) {
      settle()
      return
    }
    if (typingFrame === null) typingFrame = requestAnimationFrame(typeCharacter)
  }
  function typeCharacter() {
    typingFrame = null
    if (skipTyping || document.hidden || current !== job.chat) return revealAll()
    const offset = job.visibleContent.length
    if (!m.content.startsWith(job.visibleContent)) {
      // The final server result is authoritative if it corrects earlier deltas.
      return revealAll()
    }
    if (offset < m.content.length) {
      if (segmenter && segmentedText !== m.content) {
        segmentedText = m.content
        segments = segmenter.segment(m.content)
      }
      const part = segments?.containing(offset)
      const end = part
        ? part.index + part.segment.length
        : offset + (m.content.codePointAt(offset) > 0xffff ? 2 : 1)
      // Exactly one visible grapheme per animation frame, even for large batches.
      display(m.content.slice(0, end))
    }
    scheduleTyping()
  }
  function refresh() {
    if (renderFrame === null) {
      renderFrame = requestAnimationFrame(() => {
        renderFrame = null
        if (current === job.chat) render(false, true)
      })
    }
  }
  const onVisibility = () => {
    if (document.hidden) revealAll()
    else scheduleTyping()
  }
  document.addEventListener('visibilitychange', onVisibility)
  function waitForTyping() {
    if (job.visibleContent === m.content) return Promise.resolve()
    return new Promise((resolve) => {
      drained = resolve
      scheduleTyping()
    })
  }
  function event(e) {
    if (e.type === 'delta') {
      m.content += e.text
      scheduleTyping()
      return
    }
    if (e.type === 'status') m.trace.push(e.text)
    if (e.type === 'source') m.sources.push({ title: e.title, url: e.url })
    if (e.type === 'model') m.model = e.model
    if (e.type === 'file') m.files.push({ text: e.text, name: e.name })
    if (e.type === 'memory' && !job.temp) m.memory = e.text
    refresh()
  }
  try {
    const row = await follow(job.id, event, (status) => {
      if (job.status !== status) {
        job.status = status
        toolbar()
        refresh()
      }
    })
    job.status = row.status
    if (row.status === 'done') {
      m.content = row.result || m.content
      scheduleTyping()
    } else {
      job.finishTyping()
      const reasons = {
        INVALID_REQUEST: t(
          'Проверьте размер запроса, выбранную модель и поддержку изображений',
          'Check prompt length, model and image support',
        ),
        GENERATION_FAILED: t('Модель не завершила ответ', 'The model failed to finish'),
        TIME_LIMIT: t('Истекло время выполнения', 'Time limit reached'),
        QUEUE_TIMEOUT: t('Задача слишком долго ожидала в очереди', 'Queue timeout'),
        WORKER_TIMEOUT: t('Сессия Kaggle перестала отвечать', 'Kaggle stopped responding'),
        WORKER_STOPPED: t('Сессия Kaggle остановлена', 'Kaggle session stopped'),
        PAUSE_TIMEOUT: t('Превышено время паузы', 'Pause timed out'),
        STORAGE_ERROR: t('Ошибка сохранения ответа', 'Error saving answer'),
      }
      m.error = statuses[row.status] + (row.result ? ' · ' + (reasons[row.result] || row.result) : '')
    }
    delete m.job
    if (job.temp) await control(job.id, 'delete')
    else await flush()
    await waitForTyping()
  } catch (e) {
    job.finishTyping()
    notify(e)
    m.error = t(
      'Связь прервалась. Обновите страницу для проверки задачи.',
      'Connection lost. Reload to check the task.',
    )
  } finally {
    document.removeEventListener('visibilitychange', onVisibility)
    if (renderFrame !== null) cancelAnimationFrame(renderFrame)
    if (typingFrame !== null) cancelAnimationFrame(typingFrame)
    active = null
    toolbar()
    side()
    if (current === job.chat) render(false, true)
    check()
  }
}
init()
check()
setInterval(() => {
  if (!document.hidden) check()
}, 30000)
openChat()
try {
  await load()
  ready = true
  const chat = s.chats.find((c) => c.messages.at(-1)?.job)
  if (chat) {
    const m = chat.messages.at(-1)
    active = { chat, id: m.job, message: m, status: 'reconnect' }
    openChat(chat)
    monitor(active)
  } else openChat()
} catch (e) {
  notify(e)
}
