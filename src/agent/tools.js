import { zipFiles } from './zip.js';
const utf8 = new TextEncoder();
const safeName = /^(?![./])(?:[\p{L}\p{N}_ -]+\/)*[\p{L}\p{N}_ -]+(?:\.[\p{L}\p{N}_-]+)+$/u;
export function fileName(value) {
  if (
    typeof value !== 'string' ||
    value.length > 100 ||
    !safeName.test(value) ||
    value.includes('..')
  )
    throw Error('Недопустимый путь к файлу проекта.');
  return value;
}
function fileOf(state, path) {
  fileName(path);
  if (!Object.hasOwn(state.files, path)) throw Error('Файл не найден: ' + path);
  return state.files[path];
}
export function bytesOf(file) {
  return file.encoding === 'base64'
    ? Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
    : utf8.encode(file.data);
}
export async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
function base64(bytes) {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}
async function write(state, path, data, encoding = 'utf8') {
  fileName(path);
  if (!Object.hasOwn(state.files, path) && Object.keys(state.files).length >= 24)
    throw Error('Предел 24 файлов на задачу.');
  const file = { data, encoding };
  const bytes = bytesOf(file);
  if (
    bytes.length > 100000 ||
    Object.entries(state.files).reduce((n, [p, f]) => n + (p === path ? 0 : f.size), bytes.length) >
      240000
  )
    throw Error('Превышен размер файла или проекта.');
  if (path.endsWith('.json')) JSON.parse(data);
  file.size = bytes.length;
  file.sha256 = await digest(bytes);
  state.files[path] = file;
  return { path, size: file.size, sha256: file.sha256 };
}
function csv(text) {
  const rows = [];
  let row = [],
    field = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && (quoted || field === '')) {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && c === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (quoted) throw Error('Незакрытые кавычки в CSV.');
  if (row.length || field !== '') {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
async function publicJSON(url, signal) {
  const r = await fetch(url, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal,
  });
  if (!r.ok) throw Error('Источник вернул HTTP ' + r.status);
  const reader = r.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 900000) throw Error('Ответ источника слишком большой.');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
function schema(properties) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const str = (maxLength, minLength = 1) => ({ type: 'string', minLength, maxLength });
const pathArg = str(100);
function tool(
  id,
  description,
  props,
  handler,
  permission = 'project',
  risk = 'local',
  timeout = 8000,
) {
  return { id, description, schema: schema(props), handler, permission, risk, timeout };
}
const wiki = 'https://en.wikipedia.org/w/api.php';
function wikiURL(args) {
  const u = new URL(wiki);
  u.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    formatversion: '2',
    ...args,
  });
  return u;
}
export const registry = new Map(
  [
    tool('project.list', 'List the files and project notes', {}, (s) => ({
      files: Object.entries(s.files).map(([path, f]) => ({ path, size: f.size })),
      notes: s.notes,
      project: s.project,
    })),
    tool(
      'project.create',
      'Create a named durable workspace project and its task list',
      { name: str(100), tasks: { type: 'array', minItems: 1, maxItems: 15, items: str(150) } },
      (s, a) => {
        s.project = { name: a.name, tasks: a.tasks };
        return s.project;
      },
    ),
    tool('project.note', 'Store a short working note or task list', { text: str(1200) }, (s, a) => {
      s.notes = a.text;
      return { saved: s.notes };
    }),
    tool(
      'file.read',
      'Read a text file from a character offset',
      { path: pathArg, offset: { type: 'integer', minimum: 0, maximum: 100000 } },
      (s, a) => {
        const f = fileOf(s, a.path);
        if (f.encoding !== 'utf8') throw Error('Бинарный файл.');
        return {
          path: a.path,
          text: f.data.slice(a.offset, a.offset + 3200),
          length: f.data.length,
        };
      },
    ),
    tool(
      'file.write',
      'Create or replace a named UTF-8 project file',
      { path: pathArg, text: str(42000) },
      (s, a) => {
        if (a.path.endsWith('.zip')) throw Error('Используйте archive.zip.');
        return write(s, a.path, a.text);
      },
    ),
    tool(
      'file.replace',
      'Replace one unique literal inside a text file',
      { path: pathArg, find: str(1000), replacement: str(5000, 0) },
      (s, a) => {
        const f = fileOf(s, a.path);
        if (f.encoding !== 'utf8' || f.data.split(a.find).length !== 2)
          throw Error('Требуется одно точное совпадение.');
        return write(
          s,
          a.path,
          f.data.replace(a.find, () => a.replacement),
        );
      },
    ),
    tool('file.search', 'Find a literal in project text files', { query: str(100) }, (s, a) => ({
      matches: Object.entries(s.files)
        .filter(([, f]) => f.encoding === 'utf8' && f.data.includes(a.query))
        .map(([path, f]) => ({ path, offset: f.data.indexOf(a.query) })),
    })),
    tool(
      'data.inspect',
      'Parse JSON or CSV, return keys, preview and record count',
      { path: pathArg },
      (s, a) => {
        const f = fileOf(s, a.path);
        const data = a.path.endsWith('.csv') ? csv(f.data) : JSON.parse(f.data);
        return {
          records: Array.isArray(data) ? data.length : 1,
          keys: Object.keys(data ?? {}).slice(0, 20),
          preview: JSON.stringify(Array.isArray(data) ? data.slice(0, 3) : data).slice(0, 1500),
        };
      },
    ),
    tool(
      'archive.zip',
      'Create ZIP from named text files',
      { path: pathArg, files: { type: 'array', minItems: 1, maxItems: 16, items: pathArg } },
      async (s, a) => {
        if (!a.path.endsWith('.zip')) throw Error('Нужно имя .zip');
        const entries = {};
        for (const p of a.files) {
          const f = fileOf(s, p);
          if (f.encoding !== 'utf8') throw Error('Включайте только текстовые файлы.');
          entries[p] = f.data;
        }
        const bytes = new Uint8Array(await zipFiles(entries).arrayBuffer());
        return write(s, a.path, base64(bytes), 'base64');
      },
    ),
    tool(
      'web.search',
      'Search English Wikipedia. Returns real titles, excerpts and source links',
      { query: str(140) },
      async (s, a, signal) => {
        const data = await publicJSON(
          wikiURL({ list: 'search', srsearch: a.query, srlimit: 5 }),
          signal,
        );
        const sources = data.query.search.map((x) => ({
          title: x.title,
          url: 'https://en.wikipedia.org/?curid=' + Number(x.pageid),
          excerpt: String(x.snippet || '')
            .replace(/<[^>]+>/g, '')
            .slice(0, 350),
        }));
        s.sources = [...new Map([...s.sources, ...sources].map((x) => [x.url, x])).values()].slice(
          -32,
        );
        return { sources };
      },
      'research',
      'external',
    ),
    tool(
      'web.read',
      'Read introductory text of one English Wikipedia article',
      { title: str(180) },
      async (s, a, signal) => {
        const data = await publicJSON(
          wikiURL({ titles: a.title, prop: 'extracts', explaintext: 1, exintro: 1, exchars: 3000 }),
          signal,
        );
        const p = data.query.pages[0];
        if (!p?.pageid || !p.extract) throw Error('Статья недоступна.');
        const source = {
          title: p.title,
          url: 'https://en.wikipedia.org/?curid=' + Number(p.pageid),
          excerpt: p.extract.slice(0, 450),
        };
        s.sources = [...s.sources.filter((x) => x.url !== source.url), source].slice(-32);
        return { source, text: p.extract.slice(0, 3000) };
      },
      'research',
      'external',
    ),
    tool(
      'github.read',
      'Read a public GitHub directory or text file in the approved repository',
      { path: str(180, 0) },
      async (s, a, signal) => {
        if (
          !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(s.permissions.repo) ||
          !a.path.split('/').every((p) => !p || (/^[\w.-]+$/.test(p) && p !== '.' && p !== '..'))
        )
          throw Error('Недопустимый путь GitHub.');
        const u =
          'https://api.github.com/repos/' +
          s.permissions.repo +
          '/contents/' +
          a.path.split('/').map(encodeURIComponent).join('/');
        const data = await publicJSON(u, signal);
        if (Array.isArray(data))
          return { entries: data.slice(0, 100).map((x) => ({ path: x.path, type: x.type })) };
        if (data.type !== 'file' || data.encoding !== 'base64' || data.size > 60000)
          throw Error('Требуется небольшой текстовый файл.');
        const bytes = Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0));
        return {
          path: data.path,
          sha: data.sha,
          text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).slice(0, 3200),
        };
      },
      'github',
      'external',
    ),
  ].map((t) => [t.id, t]),
);
function valid(value, s) {
  if (s.type === 'string')
    return typeof value === 'string' && value.length >= s.minLength && value.length <= s.maxLength;
  if (s.type === 'integer')
    return Number.isInteger(value) && value >= s.minimum && value <= s.maximum;
  if (s.type === 'array')
    return (
      Array.isArray(value) &&
      value.length >= s.minItems &&
      value.length <= s.maxItems &&
      value.every((v) => valid(v, s.items))
    );
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === s.required.length &&
    s.required.every((k) => Object.hasOwn(value, k) && valid(value[k], s.properties[k]))
  );
}
export function allowed(tool, state) {
  return (
    tool.permission === 'project' ||
    (tool.permission === 'research' && state.permissions.research) ||
    (tool.permission === 'github' && Boolean(state.permissions.repo))
  );
}
export function validateCall(state, call) {
  const t = registry.get(call.tool);
  if (!t || !allowed(t, state) || !valid(call.args, t.schema))
    throw Error('Инструмент, разрешение или аргументы недопустимы.');
  if (t.permission === 'project' && call.args.path) fileName(call.args.path);
  return t;
}
export function approvalNeeded(t, s, a, cached = false) {
  if (s.permissions.approval === 'ask') return true;
  if (s.permissions.approval === 'all' || cached) return false;
  return (
    t.risk === 'external' ||
    (t.id === 'project.create' && !!s.project) ||
    (t.id === 'project.note' && !!s.notes && s.notes !== a.text) ||
    (['file.write', 'file.replace', 'archive.zip'].includes(t.id) && Object.hasOwn(s.files, a.path))
  );
}
export async function verifyFiles(s) {
  if (!s.outputs.length) throw Error('План должен определять выходные файлы.');
  await Promise.all(
    s.outputs.map(async (p) => {
      const f = fileOf(s, p),
        bytes = bytesOf(f);
      if (!bytes.length || bytes.length !== f.size || (await digest(bytes)) !== f.sha256)
        throw Error('Файл не прошёл проверку: ' + p);
      if (p.endsWith('.json')) JSON.parse(f.data);
      if (p.endsWith('.csv')) csv(f.data);
    }),
  );
  if (
    s.sources.length &&
    !s.outputs.some(
      (p) =>
        s.files[p].encoding === 'utf8' && s.sources.some((x) => s.files[p].data.includes(x.url)),
    )
  )
    throw Error('Добавьте использованные ссылки в итоговый файл.');
}
