import { parse } from './parser.js';
import { el, button, copy, download, icon } from './ui.js';
import { safeLink } from './data.js';
let math, highlight;
function mathNode(source, display) {
  const box = el(display ? 'div' : 'span', display ? 'math-display' : 'math-inline', source);
  if (!math) {
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = 'assets/vendor/math.css';
    document.head.append(link);
    math = import('../assets/vendor/math.js').then((m) => m.default);
  }
  math
    .then((k) =>
      k.render(source, box, {
        displayMode: display,
        throwOnError: false,
        trust: false,
        strict: 'ignore',
        maxExpand: 500,
        maxSize: 20,
      }),
    )
    .catch(() => {});
  return box;
}
const extensions = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  bash: 'sh',
  markup: 'html',
  plaintext: 'txt',
};
const aliases = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  html: 'markup',
  xml: 'markup',
  sh: 'bash',
};
function colored(tokens, parent) {
  for (const token of Array.isArray(tokens) ? tokens : [tokens]) {
    if (typeof token === 'string') parent.append(document.createTextNode(token));
    else {
      const span = el('span', 'token ' + token.type);
      colored(token.content, span);
      parent.append(span);
    }
  }
}
export function codeBlock(value, info = '') {
  const lang = (info.trim().split(/\s/)[0] || 'text').slice(0, 40),
    grammar = aliases[lang] || lang;
  const box = el('div', 'code-block'),
    head = el('div', 'code-head'),
    pre = el('pre'),
    code = el('code', '', value);
  const toggle = button('Свернуть код', null, 'code-toggle');
  toggle.textContent = lang;
  toggle.prepend(icon('down'));
  toggle.setAttribute('aria-expanded', 'true');
  toggle.onclick = () => {
    pre.hidden = !pre.hidden;
    toggle.setAttribute('aria-expanded', String(!pre.hidden));
    toggle.title = toggle.ariaLabel = pre.hidden ? 'Развернуть код' : 'Свернуть код';
  };
  const cp = button('Копировать код', 'copy');
  cp.onclick = () => copy(value);
  const dl = button('Скачать код', 'download');
  dl.onclick = () =>
    download(
      new Blob([value], { type: 'text/plain' }),
      'axion.' + (extensions[grammar] || (/^[a-z0-9]{1,10}$/i.test(lang) ? lang : 'txt')),
    );
  head.append(toggle, cp, dl);
  const lines = el(
    'span',
    'code-lines',
    Array.from({ length: value.trimEnd().split('\n').length }, (_, i) => i + 1).join('\n'),
  );
  lines.ariaHidden = 'true';
  pre.append(lines, code);
  box.append(head, pre);
  if (
    value.length <= 65536 &&
    /^(javascript|typescript|python|markup|bash|json|css|sql|clike)$/.test(grammar)
  ) {
    window.Prism ||= { manual: true };
    highlight ||= import('../assets/vendor/highlight.js').then((m) => m.default);
    highlight
      .then((p) => {
        if (!p.languages[grammar]) return;
        const frag = document.createDocumentFragment();
        colored(p.tokenize(value, p.languages[grammar]), frag);
        code.replaceChildren(frag);
      })
      .catch(() => {});
  }
  return box;
}
const allowed = new Set(
  'p strong em s a blockquote ul ol li table thead tbody tr th td h1 h2 h3 h4 h5 h6'.split(' '),
);
function addText(node, value, sources) {
  if (!sources.length || !value.includes('[')) {
    node.append(document.createTextNode(value));
    return;
  }
  for (const part of value.split(/(\[\d{1,3}\])/g)) {
    const index = /^\[(\d+)\]$/.exec(part);
    const url = index && safeLink(sources[Number(index[1]) - 1]?.url);
    if (url) node.append(anchor(url, part));
    else node.append(document.createTextNode(part));
  }
}
function anchor(url, text) {
  const a = el('a', '', text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function renderTokens(tokens, parent, sources, context = { node: parent, stack: [] }) {
  let { node, stack } = context;
  const attr = (t, name) => t.attrs?.find((a) => a[0] === name)?.[1];
  for (const t of tokens) {
    if (t.nesting === -1) {
      node = stack.pop() || parent;
      continue;
    }
    if (t.nesting === 1) {
      let child;
      if (t.tag === 'a') {
        const url = safeLink(attr(t, 'href'));
        child = url ? anchor(url) : el('span');
      } else child = el(allowed.has(t.tag) ? t.tag : 'span');
      if (t.tag === 'ol' && attr(t, 'start')) child.start = Number(attr(t, 'start'));
      if (t.tag === 'table') {
        const wrap = el('div', 'table-wrap');
        wrap.append(child);
        node.append(wrap);
      } else node.append(child);
      stack.push(node);
      node = child;
      continue;
    }
    switch (t.type) {
      case 'inline':
        renderTokens(t.children || [], node, sources);
        break;
      case 'text': {
        const task = node.closest?.('li') && !node.textContent && /^\[([ xX])\]\s+/.exec(t.content);
        if (task) {
          const check = el('input');
          check.type = 'checkbox';
          check.checked = task[1] !== ' ';
          check.disabled = true;
          node.append(check, ' ');
        }
        addText(node, task ? t.content.slice(task[0].length) : t.content, sources);
        break;
      }
      case 'code_inline':
        node.append(el('code', '', t.content));
        break;
      case 'code_block':
      case 'fence':
        node.append(codeBlock(t.content, t.info));
        break;
      case 'hardbreak':
      case 'softbreak':
        node.append(el('br'));
        break;
      case 'hr':
        node.append(el('hr'));
        break;
      case 'image': {
        const url = safeLink(attr(t, 'src'));
        if (url) node.append(anchor(url, t.content || 'Изображение'));
        break;
      }
      case 'math_inline':
      case 'math_block':
        node.append(mathNode(t.content, t.type === 'math_block'));
        break;
      case 'safe_details': {
        const d = el('details');
        d.append(el('summary', '', t.info));
        const child = el('div');
        markdown(child, t.content, sources);
        d.append(child);
        node.append(d);
        break;
      }
    }
  }
  context.node = node;
}
export function markdown(node, text, sources = []) {
  if (text?.length > 32768) {
    largeMarkdown(node, text, sources);
    return;
  }
  const frag = document.createDocumentFragment();
  renderTokens(parse(String(text || '')), frag, sources);
  node.replaceChildren(frag);
}
// Append text directly to the live tail. Format completed blocks once; open
// paragraphs, fenced code and tables never force a whole-response frame parse.
export class LiveMarkdown {
  constructor(node) {
    this.node = node;
    this.reset();
  }
  reset() {
    this.node.replaceChildren();
    this.lines = [];
    this.partial = '';
    this.fence = '';
    this.math = '';
    this.detail = false;
    this.newTail();
  }
  newTail() {
    this.tail = el('span', 'stream-tail cursor');
    this.text = new Text();
    this.tail.append(this.text);
    this.node.append(this.tail);
  }
  append(chunk) {
    if (!chunk.includes('\n')) {
      this.partial += chunk;
      this.text.appendData(chunk);
      return;
    }
    const lines = (this.partial + chunk).split('\n');
    this.partial = lines.pop();
    const blocks = [];
    for (const line of lines) {
      this.lines.push(line);
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      let boundary = false;
      if (this.fence) {
        if (
          fence?.[0] === this.fence[0] &&
          fence.length >= this.fence.length &&
          line.trim() === fence
        ) {
          this.fence = '';
          boundary = true;
        }
      } else if (fence) this.fence = fence;
      else if (this.math) {
        if (line.trim().endsWith(this.math)) {
          this.math = '';
          boundary = true;
        }
      } else if (line.trim() === '$$' || line.trim() === '\\[')
        this.math = line.trim() === '$$' ? '$$' : '\\]';
      else if (line.trim() === '<details>') this.detail = true;
      else if (line.trim() === '</details>') {
        this.detail = false;
        boundary = true;
      } else if (!line.trim() && !this.detail) boundary = true;
      if (boundary) {
        blocks.push(this.lines.join('\n'));
        this.lines = [];
      }
    }
    if (!blocks.length) {
      this.text.appendData(chunk);
      return;
    }
    const block = el('div');
    this.tail.replaceWith(block);
    markdown(block, blocks.join('\n'));
    this.newTail();
    this.text.data = this.lines.length ? this.lines.join('\n') + '\n' + this.partial : this.partial;
  }
}

// Parse long answers off-thread. A shared worker retains its token cursor
// and releases one bounded batch per acknowledgement from the renderer.
let worker,
  id = 0,
  idleTimer;
const jobs = new Map();
function idle() {
  if (jobs.size) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!jobs.size) {
      worker?.terminate();
      worker = null;
    }
  }, 15000);
}
function largeMarkdown(node, text, sources) {
  const view = el('div', 'render-pending');
  view.setAttribute('aria-busy', 'true');
  view.textContent = text;
  node.replaceChildren(view);
  const output = document.createDocumentFragment();
  const job = ++id,
    context = { node: output, stack: [] };
  function complete() {
    view.classList.remove('render-pending');
    view.removeAttribute('aria-busy');
    jobs.delete(job);
    idle();
  }
  function fallback() {
    view.textContent = text;
    complete();
  }
  requestAnimationFrame(() => {
    if (!view.isConnected) return;
    try {
      if (!worker) {
        worker = new Worker(new URL('./markdown-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => jobs.get(data.job)?.receive(data);
        worker.onerror = () => {
          const pending = [...jobs.values()];
          worker?.terminate();
          worker = null;
          for (const job of pending) job.fallback();
        };
      }
      clearTimeout(idleTimer);
      jobs.set(job, {
        fallback,
        receive(data) {
          if (!view.isConnected) {
            worker?.postMessage({ job, cancel: true });
            complete();
            return;
          }
          if (data.failed) {
            fallback();
            return;
          }
          renderTokens(data.tokens, output, sources, context);
          if (data.done) {
            view.replaceChildren(output);
            complete();
          } else requestAnimationFrame(() => worker?.postMessage({ job }));
        },
      });
      worker.postMessage({ job, text });
    } catch {
      fallback();
    }
  });
}
