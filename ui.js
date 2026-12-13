import { $, esc, icon, icons, t, toast, lang } from './common.js'

export const models = {
  auto: ['Auto', 'sparkles', t('Выбор по задаче', 'Choose based on the task')],
  mini: ['Axion 1.0', 'zap', t('Повседневные задачи', 'Everyday tasks')],
  pro: ['Axion 1.5 Pro', 'orbit', t('Сложные задачи и субагенты', 'Complex tasks and subagents')],
}
export const modes = {
  auto: [t('Авто', 'Auto'), 'sparkles'],
  instant: ['Instant', 'zap'],
  thinking: ['Thinking', 'brain'],
  deep: ['Deep Thinking', 'brain-circuit'],
  work: ['Deep Work', 'layers'],
  agent: [t('Агент', 'Agent'), 'bot'],
  research: [t('Исследование', 'Deep Research'), 'telescope'],
}
export function title(el, label) {
  el.title = label
  el.setAttribute('aria-label', label)
}
export function button(name, label, attr = '') {
  return (
    '<button class="icon" title="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '" ' +
    attr +
    '>' +
    icon(name, 17) +
    '</button>'
  )
}
export const item = (i, label, id) =>
  '<button class="listbtn" id="' + id + '">' + icon(i) + esc(label) + '</button>'
export const close = () => $('#modal').close()
export function modal(name, body) {
  const box = $('#modal')
  box.innerHTML =
    '<div class="top"><h2>' +
    esc(name) +
    '</h2>' +
    button('x', t('Закрыть', 'Close'), 'id="close"') +
    '</div>' +
    body +
    '<p id="alert" role="alert" class="danger"></p>'
  $('#close').onclick = close
  box.onclick = (e) => {
    if (
      e.target === box &&
      (e.offsetX < 0 || e.offsetX > box.clientWidth || e.offsetY < 0 || e.offsetY > box.clientHeight)
    )
      close()
  }
  icons()
  if (!box.open) box.showModal()
  box.querySelector('input:not([type=checkbox]),textarea')?.focus()
  return box
}
export function notify(e) {
  let text = e?.message || String(e)
  if ($('#modal').open) $('#alert').textContent = text
  else toast(text)
}
export function ask(name, value, fn, long = false) {
  modal(
    name,
    '<form id="form">' +
      (long
        ? '<textarea id="value" required maxlength="6000">' + esc(value) + '</textarea>'
        : '<input id="value" type="text" required maxlength="130" value="' + esc(value) + '">') +
      '<div class="row"><div class="spacer"></div><button class="primary">' +
      t('Сохранить', 'Save') +
      '</button></div></form>',
  )
  $('#form').onsubmit = (e) => {
    e.preventDefault()
    const v = $('#value').value.trim()
    if (v) {
      close()
      fn(v)
    }
  }
}
export function confirmDialog(question, fn, label = t('Удалить', 'Delete')) {
  modal(
    t('Подтверждение', 'Confirm'),
    '<p>' +
      esc(question) +
      '</p><div class="row"><div class="spacer"></div><button id="no">' +
      t('Отмена', 'Cancel') +
      '</button><button class="primary" id="yes">' +
      esc(label) +
      '</button></div>',
  )
  $('#no').onclick = close
  $('#yes').onclick = () => {
    close()
    fn()
  }
}
export const hideMenu = () => ($('#menu').hidden = true)
export function menu(anchor, items, selected) {
  const el = $('#menu')
  if (anchor === menu.active && !el.hidden) {
    hideMenu()
    return
  }
  menu.active = anchor
  el.innerHTML = items
    .map(
      ([i, name, , id, sub]) =>
        '<button>' +
        icon(i) +
        '<span>' +
        esc(name) +
        (sub ? '<small>' + esc(sub) + '</small>' : '') +
        '</span>' +
        (id && id === selected
          ? '<span class="spacer"></span><span class="red">' + icon('check') + '</span>'
          : '') +
        '</button>',
    )
    .join('')
  ;[...el.children].forEach(
    (b, j) =>
      (b.onclick = () => {
        hideMenu()
        items[j][2]()
      }),
  )
  icons()
  el.hidden = false
  const r = anchor.getBoundingClientRect()
  el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 9, r.left)) + 'px'
  el.style.top =
    Math.max(
      8,
      r.bottom + el.offsetHeight + 12 > innerHeight ? r.top - el.offsetHeight - 6 : r.bottom + 6,
    ) + 'px'
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#menu') && !menu.active?.contains(e.target)) hideMenu()
})
window.addEventListener('resize', hideMenu)
export function copy(text) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(t('Скопировано', 'Copied')))
    .catch(notify)
}
export function markdown(el, text, edit) {
  // Avoid accidental third-party image requests and preserve math delimiters.
  const math = []
  const src = text.replace(
    /```[\s\S]*?```|`[^`\n]+`|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|\$[^\s$][^$\n]*?\$/g,
    (x) => (x.startsWith('`') ? x : 'AXMATH' + (math.push(x) - 1) + 'END'),
  )
  const renderer = new marked.Renderer()
  renderer.html = ({ text }) => esc(text)
  renderer.image = ({ text }) => esc(text)
  const html = marked.parse(src, { renderer, breaks: true })
  el.innerHTML = DOMPurify.sanitize(
    html.replace(/AXMATH(\d+)END/g, (x, i) => esc(math[i] ?? x)),
    {
      ALLOWED_TAGS: [
        'p',
        'div',
        'a',
        'blockquote',
        'b',
        'strong',
        'sup',
        'sub',
        'del',
        'em',
        'ul',
        'ol',
        'li',
        'pre',
        'code',
        'br',
        'hr',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'table',
        'thead',
        'tbody',
        'th',
        'tr',
        'td',
      ],
      ALLOWED_ATTR: ['class', 'href', 'start'],
      ALLOWED_URI_REGEXP: /^https?:\/\//i,
    },
  )
  el.querySelectorAll('a').forEach((a) => {
    a.rel = 'noopener noreferrer'
    a.target = '_blank'
  })
  for (const node of el.querySelectorAll('pre code')) {
    const text = node.textContent,
      name = node.className.replace('language-', '').split(' ')[0]
    if (hljs.getLanguage(name) && text.length < 80000) hljs.highlightElement(node)
    const bar = document.createElement('div')
    bar.className = 'codebar'
    bar.innerHTML =
      esc(name) +
      '<span class="spacer"></span><button>' +
      icon('panels-top-left', 14) +
      ' Canvas</button>' +
      button('copy', t('Копировать', 'Copy'))
    bar.querySelector('button').onclick = () =>
      edit({
        name:
          'code.' +
          ({ python: 'py', javascript: 'js', typescript: 'ts', markdown: 'md' }[name] || name || 'txt'),
        text,
      })
    bar.lastElementChild.onclick = () => copy(text)
    node.before(bar)
  }
  renderMathInElement(el, {
    throwOnError: false,
    trust: false,
    maxExpand: 500,
    maxSize: 20,
    delimiters: [
      ['$$', '$$', true],
      ['\\[', '\\]', true],
      ['\\(', '\\)', false],
      ['$', '$', false],
    ].map(([left, right, display]) => ({ left, right, display })),
  })
}
export function download(data, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
