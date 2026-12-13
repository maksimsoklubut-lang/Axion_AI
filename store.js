import { db, ok, auth, t, toast, uid, size } from './common.js'

export const state = {
  chats: [],
  projects: [],
  memory: [],
  docs: [],
  prefs: { temperature: 0.7, memory: true, agents: true, python: false },
  model: 'pro',
  mode: 'auto',
}
export let user = null
let pending = Promise.resolve(),
  version,
  storage,
  timer,
  loaded = false,
  conflict = false
async function local(action = 'get', data) {
  if (!storage)
    storage = await new Promise((resolve, reject) => {
      const r = indexedDB.open('axion:' + location.pathname.replace(/index\.html$/, ''), 1)
      r.onupgradeneeded = () => r.result.createObjectStore('cache')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  return new Promise((resolve, reject) => {
    const tx = storage.transaction('cache', action === 'get' ? 'readonly' : 'readwrite'),
      store = tx.objectStore('cache')
    const r = action === 'get' ? store.get('workspace') : store.put(data, 'workspace')
    tx.oncomplete = () => resolve(r.result)
    tx.onabort = () => reject(tx.error)
  })
}
export async function load() {
  user = await auth()
  let data
  if (user) {
    const record = await ok(db.from('workspaces').select('data').eq('user_id', user.id).maybeSingle())
    if (record) {
      data = record.data
      version = data.rev
    }
  } else if (!db) data = await local()
  if (data) Object.assign(state, data)
  if (db)
    db.auth.onAuthStateChange((event, session) => {
      if (user && event !== 'INITIAL_SESSION' && session?.user.id !== user.id) location.reload()
    })
  loaded = true
}
let signingIn
export async function identify() {
  if (db && !user) {
    signingIn ??= auth(true).finally(() => {
      signingIn = null
    })
    user = await signingIn
  }
  if (!user) throw Error(t('Требуется подключение Supabase', 'Connect Supabase first'))
  if ((await auth())?.id !== user.id)
    throw Error(t('Аккаунт изменился. Обновите страницу.', 'Account changed. Reload.'))
  return user
}
async function write() {
  if (!loaded || conflict)
    throw Error(t('Хранилище недоступно. Обновите страницу.', 'Storage unavailable. Reload the page.'))
  const data = structuredClone(state)
  if (!db) return local('put', data)
  if (size(data) > 9.7 * 1024 ** 2)
    throw Error(
      t(
        'Хранилище заполнено. Удалите ненужные файлы или чаты.',
        'Storage full. Remove unused files or chats.',
      ),
    )
  await identify()

  data.rev = uid()
  const table = db.from('workspaces')
  const q = version
    ? table.update({ data }).eq('user_id', user.id).eq('data->>rev', version)
    : table.insert({ user_id: user.id, data })
  const { data: rows, error } = await q.select('user_id')
  if (error && error.code !== '23505') throw error
  if (!rows?.length) {
    conflict = true
    throw Error(
      t(
        'Данные изменились на другом устройстве. Скачайте копию в настройках и обновите страницу.',
        'Data changed on another device. Export a copy in settings and reload.',
      ),
    )
  }
  version = data.rev
}
export function flush() {
  clearTimeout(timer)
  pending = pending.catch(() => {}).then(write)
  return pending
}
export function save() {
  clearTimeout(timer)
  timer = setTimeout(() => flush().catch((e) => toast(e.message)), db ? 160 : 0)
}
export async function control(id, action) {
  return ok(db.rpc('control', { job_id: id, action }))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export async function follow(id, onEvent, onState) {
  let seq = 0,
    failures = 0
  for (;;) {
    try {
      const row = await ok(db.from('jobs').select('status,result').eq('id', id).maybeSingle())
      if (!row) return { status: 'canceled' }
      onState(row.status)
      if (row.status !== 'queued') {
        for (;;) {
          const events = await ok(
            db
              .from('job_events')
              .select('seq,event')
              .eq('job_id', id)
              .gt('seq', seq)
              .order('seq')
              .limit(100),
          )
          for (const { seq: n, event } of events) {
            onEvent(event)
            seq = n
          }
          if (events.length < 100) break
        }
      }
      if (['done', 'error', 'canceled'].includes(row.status)) return row
      failures = 0
      await wait(row.status === 'running' ? 750 : 1700)
    } catch (e) {
      if (++failures >= 8) throw e
      onState('reconnect')
      await wait(1200 * failures)
    }
  }
}
