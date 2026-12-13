import { SUPABASE_URL, SUPABASE_PUBLIC_KEY } from './config.js'
export const $ = (s) => document.querySelector(s)
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const icon = (name, size = 18) =>
  '<i data-lucide="' + name + '" width="' + size + '" height="' + size + '"></i>'
export function icons() {
  lucide.createIcons({ attrs: { 'stroke-width': 1.75, 'aria-hidden': true } })
}
export const language = () =>
  localStorage.axionLang || (/^ru|^uk|^be/i.test(navigator.language) ? 'ru' : 'en')
export const lang = language(),
  t = (ru, en) => (lang === 'ru' ? ru : en)
document.documentElement.lang = lang
document.documentElement.dataset.theme = localStorage.axionTheme || 'dark'
export const configured = !!(SUPABASE_URL && SUPABASE_PUBLIC_KEY)
export const db = configured
  ? supabase.createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
      auth: {
        flowType: 'pkce',
        storageKey:
          'axion-' + new URL(SUPABASE_URL).hostname + '-' + new URL('./', import.meta.url).pathname,
      },
    })
  : null
export async function ok(request) {
  const { error, data } = await request
  if (error) throw error
  return data
}
export async function auth(create = false) {
  if (!db) return null
  let { session } = await ok(db.auth.getSession())
  if (!session && create) ({ session } = await ok(db.auth.signInAnonymously()))
  return session?.user
}
export function google(link = false) {
  const options = { redirectTo: new URL('./', location.href).href }
  return ok(
    link
      ? db.auth.linkIdentity({ provider: 'google', options })
      : db.auth.signInWithOAuth({ provider: 'google', options }),
  )
}
export function toast(message) {
  const el = $('#notice')
  el.hidden = false
  el.textContent = message
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => (el.hidden = true), 5500)
}
export const uid = () => crypto.randomUUID()
export const size = (x) => new Blob([JSON.stringify(x)]).size
