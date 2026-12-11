export const CHAT_TABLE = 'axion_pages_chats';
const guestKey = 'axion-pages-guest-v1';
export const newId = () => crypto.randomUUID();
export function safeLink(value) {
  try {
    const u = new URL(value);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
export function trustedOrigin(value, config) {
  const link = safeLink(value);
  if (!link) return null;
  const u = new URL(link);
  if (u.protocol !== 'https:' || u.port || u.pathname !== '/' || u.search || u.hash) return null;
  const allowed =
    config.allowedTunnelHosts.includes(u.hostname) ||
    config.allowedTunnelSuffixes.some(
      (suffix) => suffix.startsWith('.') && u.hostname.endsWith(suffix),
    );
  return allowed ? u.origin : null;
}
export function lease(row, config, now = Date.now()) {
  if (!row?.instance || !row.heartbeat) return null;
  const base = trustedOrigin(row.endpoint, config);
  const age = now - Date.parse(row.heartbeat);
  return base && age >= -60000 && age < 45000 ? { ...row, base } : null;
}
export function sameTarget(a, b) {
  return !!a && !!b && a.instance === b.instance && a.base === b.base;
}
export function dateGroup(value, now = new Date()) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return 'Без даты';
  const day = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((day(now) - day(d)) / 86400000);
  if (days <= 0) return 'Сегодня';
  if (days === 1) return 'Вчера';
  if (days <= 7) return 'Предыдущие 7 дней';
  if (days <= 30) return 'Предыдущие 30 дней';
  return 'Ранее';
}
export function makeChat(title = 'Новый чат', messages = []) {
  return { id: newId(), title, messages, revision: 0, updated_at: new Date().toISOString() };
}
export function readGuest() {
  const raw = JSON.parse(localStorage.getItem(guestKey) || '[]');
  if (!Array.isArray(raw) || raw.some((c) => !c || !Array.isArray(c.messages)))
    throw Error('Не удалось прочитать локальную историю.');
  return raw;
}
export function writeGuest(chats) {
  try {
    localStorage.setItem(guestKey, JSON.stringify(chats));
  } catch {
    throw Error('Не удалось сохранить историю на устройстве. Экспортируйте чаты.');
  }
}
export function readOrganization(owner) {
  try {
    return new Map(JSON.parse(localStorage.getItem('axion-org-' + (owner || 'guest')) || '[]'));
  } catch {
    return new Map();
  }
}
export function writeOrganization(owner, map) {
  localStorage.setItem('axion-org-' + (owner || 'guest'), JSON.stringify([...map]));
}
export function importedChats(raw) {
  const rows = Array.isArray(raw) ? raw : raw?.chats;
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000)
    throw Error('Нужен JSON-экспорт с 1–2000 чатами.');
  return rows.map((c) => {
    if (typeof c?.title !== 'string' || !Array.isArray(c.messages))
      throw Error('Файл содержит некорректный чат.');
    const messages = c.messages.map((m) => {
      if (!['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string')
        throw Error('Некорректное сообщение.');
      const msg = { role: m.role, content: m.content };
      for (const key of ['reason', 'meta']) if (typeof m[key] === 'string') msg[key] = m[key];
      if (m.incomplete) msg.incomplete = true;
      if(m.incomplete&&m.continued===true)msg.continued=true;
      if(typeof m.failure==='string')msg.failure=m.failure.slice(0,800);
      for (const key of ['attachments', 'artifacts'])
        if (Array.isArray(m[key]))
          msg[key] = m[key]
            .filter((f) => typeof f?.name === 'string')
            .map((f) => ({
              name: f.name,
              size: f.size,
              type: typeof f.type === 'string' ? f.type : '',
            }));
      if (Array.isArray(m.sources))
        msg.sources = m.sources
          .filter((s) => safeLink(s?.url))
          .map((s) => ({
            url: s.url,
            title: String(s.title || ''),
            excerpt: String(s.excerpt || ''),
          }));
      if (Array.isArray(m.activity))
        msg.activity = m.activity
          .slice(0, 256)
          .filter((e) => typeof e?.label === 'string' && Number.isFinite(e.ms))
          .map((e) => ({
            label: e.label.slice(0, 300),
            ms: e.ms,
            detail: String(e.detail || '').slice(0, 1000),
          }));
      if (Number.isFinite(m.thinkingMs)) msg.thinkingMs = m.thinkingMs;
      return msg;
    });
    const chat = makeChat(c.title.slice(0, 160) || 'Новый чат', messages);
    if (Number.isFinite(Date.parse(c.updated_at))) chat.updated_at = c.updated_at;
    return chat;
  });
}
export async function fetchChats(db, owner, signal) {
  const rows = [],
    page = 60;
  let last;
  for (;;) {
    let q = db
      .from(CHAT_TABLE)
      .select('id,title,revision,updated_at')
      .eq('owner', owner)
      .order('id')
      .limit(page);
    if (last) q = q.gt('id', last);
    const { data, error } = await q.abortSignal(signal);
    if (error) throw Error('Облачная история недоступна. Повторите синхронизацию.');
    rows.push(...data);
    if (data.length < page) break;
    last = data.at(-1).id;
  }
  return rows.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
}
export async function hydrateChats(db, owner, rows, signal) {
  const missing = rows.filter((chat) => !Array.isArray(chat.messages));
  for (let i = 0; i < missing.length; i += 25) {
    const group = missing.slice(i, i + 25),
      ids = group.map((chat) => chat.id);
    const { data, error } = await db
      .from(CHAT_TABLE)
      .select('id,title,messages,revision,updated_at')
      .eq('owner', owner)
      .in('id', ids)
      .abortSignal(signal);
    signal.throwIfAborted();
    if (error || data?.length !== ids.length)
      throw Error('Не удалось загрузить выбранные беседы. Обновите историю.');
    const objects = new Map(group.map((c) => [c.id, c]));
    for (const row of data) {
      const chat = objects.get(row.id);
      if (chat && !Array.isArray(chat.messages)) Object.assign(chat, row);
    }
  }
}
export async function persistChat(db, owner, chat, signal) {
  const updated_at = new Date().toISOString();
  const row = {
    owner,
    id: chat.id,
    title: chat.title,
    messages: chat.messages,
    revision: chat.revision + 1,
    updated_at,
  };
  let q = chat.revision
    ? db
        .from(CHAT_TABLE)
        .update(row)
        .eq('owner', owner)
        .eq('id', chat.id)
        .eq('revision', chat.revision)
    : db.from(CHAT_TABLE).insert(row);
  const { data, error } = await q.select('revision').abortSignal(signal);
  if (error || data?.length !== 1)
    throw Error(
      'Сохранение не подтверждено. Экспортируйте изменения перед повторной синхронизацией.',
    );
  return { revision: data[0].revision, updated_at };
}
export function requestMessages(messages, target) {
  const result = [];
  for (const m of messages.slice(target?.guest?-39:-79)) {
    if (m.role === 'assistant' && (!m.content || (m.incomplete && m.continued!==true))) continue;
    if (result.at(-1)?.role === m.role) {
      if (m.role === 'user') result.pop();
      else continue;
    }
    result.push({
      role: m.role,
      content: m.content,
      attachment_ids: (m.attachments || [])
        .filter((f) => f.id && f.instance === target.instance)
        .map((f) => f.id),
    });
  }
  if (result[0]?.role === 'assistant') result.shift();
  return result;
}
