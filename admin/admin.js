import { $, auth, db, esc, icon, icons, lang, ok, t, toast } from '../common.js'

const title = t('Панель администратора', 'Admin dashboard')
document.title = title + ' · Axion AI'
$('#area').textContent = t('Управление', 'Admin')
$('#back').innerHTML = icon('arrow-left', 16) + t('В чат', 'Back to chat')
const dashboard = $('#dashboard')
const gate = $('#gate')
const columns = 'enabled,system_prompt,max_steps,rate_limit'
const fmt = (n, d = 0) =>
  Number.isFinite(n) ? n.toLocaleString(lang, { maximumFractionDigits: d }) : '—'
const time = (value, long = false) =>
  new Date(value).toLocaleString(lang, {
    ...(long ? { day: 'numeric', month: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    second: long ? undefined : '2-digit',
  })
let owner,
  baseline,
  loading = false,
  saving = false,
  refreshTimer

function locked(message, uid = '', retry = false) {
  clearInterval(refreshTimer)
  baseline = null
  dashboard.hidden = true
  dashboard.replaceChildren()
  gate.hidden = false
  gate.innerHTML = `<span class="seal">${icon('shield-check', 31)}</span>
    <h1>${title}</h1><p>${esc(message)}</p>
    ${uid ? `<code>UUID · ${esc(uid)}</code>` : ''}
    <a class="link" href="${retry ? './' : '../'}">${retry ? icon('refresh-cw', 16) + t('Повторить', 'Retry') : t('Открыть чат', 'Open chat') + icon('arrow-right', 16)}</a>`
  icons()
}

function layout() {
  dashboard.innerHTML = `
    <div id="dash-top">
      <div><h1>${t('Работа сервера', 'Server overview')}</h1><div id="status" role="status"></div></div>
      <div class="controls"><span id="fresh"></span>
        <button id="reload" class="icon" aria-label="${t('Обновить', 'Refresh')}">${icon('refresh-cw', 16)}</button></div>
    </div>
    <dl id="summary"></dl>
    <div class="columns">
      <section>
        <h2>${icon('cpu', 19)}${t('Ресурсы Kaggle', 'Kaggle resources')}</h2>
        <div id="hardware"></div><div id="models"></div>
      </section>
      <form id="controls">
        <h2>${icon('sliders-horizontal', 19)}${t('Управление запросами', 'Request controls')}</h2>
        <label>${t('Принимать запросы', 'Accept requests')}<input type="checkbox" id="enabled" role="switch"></label>
        <p>${t('При отключении очередь приостановится. Текущий ответ будет завершён.', 'Switching off pauses the queue. The current response will finish.')}</p>
        <label>${t('Запросов в минуту на человека', 'Requests per user per minute')}<input type="number" id="rate" min="1" max="60" required></label>
        <label>${t('Максимум шагов агента', 'Maximum agent steps')}<input type="number" id="steps" min="1" max="100" required></label>
        <label for="prompt">${t('Системный промпт', 'System prompt')}<small id="count"></small></label>
        <textarea id="prompt" maxlength="8000" rows="4" placeholder="${t('Общие инструкции для моделей', 'Shared model instructions')}"></textarea>
        <div class="controls">
          <button type="button" id="undo">${t('Отменить', 'Discard')}</button>
          <button type="submit" class="primary" id="save">${t('Сохранить', 'Save changes')}</button>
        </div>
      </form>
    </div>
    <section id="log">
      <div class="line"><h2>${icon('activity', 18)}${t('Последние ошибки', 'Recent errors')}</h2>
        <small>${t('Запросы и ответы пользователей скрыты', 'User messages and answers are private')}</small></div>
      <div id="errors"></div>
    </section>
    <div class="footnote"><span>${t('Сводка за 24 часа учитывает сохранённые задания.', '24-hour totals include retained jobs.')}</span>
      <span>${t('Обновление каждые 20 с', 'Refreshes every 20 seconds')}</span></div>`
  $('#reload').onclick = refresh
  $('#controls').oninput = checkForm
  $('#controls').onsubmit = save
  $('#undo').onclick = () => fill(baseline)
  gate.hidden = true
  dashboard.hidden = false
}

function meter(label, device, gpu = false) {
  const total = device.total_mb,
    used = device.used_mb
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return ''
  const pct = Math.max(0, Math.min(100, (used * 100) / total))
  return `<div class="device">
    <div class="line">${esc(label)} <small>${gpu ? esc(device.name) : ''}</small></div>
    <div class="track ${gpu ? '' : 'ram'}"><i style="--fill:${pct}%"></i></div>
    <div class="legend"><span>${gpu ? 'VRAM' : 'RAM'} · ${fmt(used / 1024, 1)} / ${fmt(total / 1024, 1)} ${t('ГиБ', 'GiB')}</span>
    <span>${gpu ? t('Загрузка', 'Load') + ' ' + fmt(device.load) : fmt(pct)}%</span></div></div>`
}

function display(s) {
  const m = s.online ? s.metrics || {} : {}
  $('#status').innerHTML = `<span class="dot ${s.online ? 'online' : 'offline'}"></span>
    Kaggle ${s.online ? t('в сети', 'online') : t('не в сети', 'offline')} · ${s.enabled ? t('Приём открыт', 'Accepting requests') : t('Приём закрыт', 'Queue disabled')}`
  $('#fresh').textContent = t('Обновлено в ', 'Updated at ') + time(Date.now())
  const entries = [
    [t('В очереди', 'Queued'), fmt(s.queue)],
    [
      t('В работе', 'Running'),
      fmt(s.running),
      s.paused ? ' + ' + fmt(s.paused) + t(' на паузе', ' paused') : '',
    ],
    [t('Скорость', 'Last speed'), fmt(m.tokens_per_second, 1), t('ток/с', 'tok/s')],
    [t('Пользователи · 24 ч', 'Users · 24h'), fmt(s.users_24h)],
    [t('Готово · 24 ч', 'Completed · 24h'), fmt(s.done_24h)],
    [t('Ошибки · 24 ч', 'Errors · 24h'), fmt(s.errors_24h)],
  ]
  $('#summary').innerHTML = entries
    .map(
      ([key, value, unit]) =>
        `<div><dt>${key}</dt><dd>${value}${unit ? `<small>${unit}</small>` : ''}</dd></div>`,
    )
    .join('')
  const devices =
    (m.gpus || []).map((gpu, index) => meter('GPU ' + index, gpu, true)).join('') +
    meter(t('Оперативная память', 'System memory'), m.ram || {})
  $('#hardware').innerHTML =
    devices ||
    `<p class="muted">${s.online ? t('Нет данных об оборудовании.', 'No hardware data.') : t('Для получения данных запустите notebook в Kaggle.', 'Start the Kaggle notebook to see live metrics.')}</p>`
  $('#models').innerHTML = Object.values(m.models || {})
    .map(
      (model) => `<div class="model-info">
    ${icon('box', 17)}<div><strong>${esc(model.name)}</strong>
    <small>${model.vision ? t('Текст и изображения', 'Text and images') : t('Текст', 'Text')}</small></div>
    <small>${fmt(model.ctx)} ${t('токенов', 'tokens')}</small></div>`,
    )
    .join('')
  $('#models').hidden = !$('#models').children.length
  $('#errors').innerHTML = s.errors?.length
    ? `<table><thead><tr>
    <th>${t('Создано', 'Created')}</th><th>${t('Задание', 'Job')}</th><th>${t('Код ошибки', 'Error code')}</th>
    </tr></thead><tbody>${s.errors
      .map(
        (row) => `<tr><td>${esc(time(row.created_at, true))}</td>
    <td><code title="${esc(row.id)}">${esc(String(row.id).slice(0, 8))}</code></td>
    <td><code>${esc(row.code || 'OTHER')}</code></td></tr>`,
      )
      .join('')}</tbody></table>`
    : `<div class="empty">${icon('circle-check', 17)}${t('Ошибок нет', 'No errors recorded')}</div>`
  icons()
}

function readForm() {
  return {
    enabled: $('#enabled').checked,
    system_prompt: $('#prompt').value,
    max_steps: $('#steps').valueAsNumber,
    rate_limit: $('#rate').valueAsNumber,
  }
}
function differs(a, b) {
  return Object.keys(a).some((key) => a[key] !== b[key])
}
function checkForm() {
  const dirty = differs(readForm(), baseline)
  $('#save').disabled = $('#undo').disabled = saving || !dirty
  $('#count').textContent = $('#prompt').value.length + ' / 8000'
}
function fill(values) {
  baseline = values
  $('#enabled').checked = values.enabled
  $('#prompt').value = values.system_prompt
  $('#rate').value = values.rate_limit
  $('#steps').value = values.max_steps
  checkForm()
}
const readSettings = () => ok(db.from('settings').select(columns).eq('id', 1).maybeSingle())

async function save(e) {
  e.preventDefault()
  if (saving || !baseline) return
  saving = true
  const draft = readForm()
  for (const field of e.currentTarget.elements) field.disabled = true
  try {
    const latest = await readSettings()
    if (!latest) return denied()
    if (differs(latest, baseline)) {
      baseline = latest
      toast(
        t(
          'Другой администратор изменил настройки. Отмените правки для загрузки новой версии или сохраните свою повторно.',
          'Settings changed elsewhere. Discard edits to load the new version or save again to overwrite.',
        ),
      )
      return
    }
    const saved = await ok(db.from('settings').update(draft).eq('id', 1).select(columns).single())
    if (!baseline) return
    fill(saved)
    toast(t('Настройки сохранены', 'Settings saved'))
    await refresh()
  } catch {
    toast(
      t(
        'Не удалось сохранить настройки. Проверьте соединение и права доступа.',
        'Save failed. Check your connection and permissions.',
      ),
    )
  } finally {
    saving = false
    if (baseline) {
      for (const field of $('#controls').elements) field.disabled = false
      checkForm()
    }
  }
}

function denied() {
  locked(
    t(
      'Для доступа нужна роль администратора в Supabase. Передайте владельцу проекта идентификатор своего аккаунта.',
      'This page requires a Supabase admin role. Send your account ID to the project owner.',
    ),
    owner,
  )
}

async function refresh() {
  if (loading || !owner) return
  loading = true
  if ($('#reload')) $('#reload').disabled = true
  try {
    const [stats, settings] = await Promise.all([ok(db.rpc('admin_stats')), readSettings()])
    if (!settings) return denied()
    if (!baseline) layout()
    if (!baseline || (!saving && !differs(readForm(), baseline))) fill(settings)
    display(stats)
  } catch (error) {
    if (error.code === '42501' || error.message === 'forbidden') return denied()
    if (!baseline)
      locked(
        t(
          'Не удалось подключиться к Supabase. Проверьте конфигурацию проекта и выполнение setup.sql.',
          'Cannot reach Supabase. Check your project settings and confirm that setup.sql was applied.',
        ),
        '',
        true,
      )
    else
      $('#status').textContent = t(
        'Связь потеряна. Показаны последние данные.',
        'Connection lost. Showing the last known data.',
      )
  } finally {
    loading = false
    if ($('#reload')) $('#reload').disabled = false
  }
}

async function start() {
  if (!db)
    return locked(
      t(
        'Для подключения укажите URL и публичный ключ Supabase в config.js, затем выполните setup.sql в SQL Editor.',
        'Add the Supabase URL and publishable key to config.js, then run setup.sql in the SQL Editor.',
      ),
    )
  const user = await auth()
  owner = user?.id
  db.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || session?.user?.id !== owner) {
      dashboard.replaceChildren()
      location.reload()
    }
  })
  if (!user)
    return locked(
      t(
        'Откройте чат и войдите через Google с аккаунтом администратора. Затем вернитесь на эту страницу.',
        'Open the chat and sign in with your admin Google account. Then return to this page.',
      ),
    )
  await refresh()
  if (!baseline && user.is_anonymous) {
    return locked(
      t(
        'Откройте чат и войдите через Google с аккаунтом администратора. Затем вернитесь на эту страницу.',
        'Open the chat and sign in with your admin Google account. Then return to this page.',
      ),
    )
  }
  if (baseline) {
    refreshTimer = setInterval(() => {
      if (!document.hidden) refresh()
    }, 20000)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && baseline) refresh()
    })
  }
}
start().catch(() =>
  locked(
    t(
      'Не удалось проверить сеанс. Войдите в чат повторно.',
      'Could not verify the session. Sign in again from the chat.',
    ),
  ),
)
