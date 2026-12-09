import MarkdownIt from '../assets/vendor/markdown.js';
import { safeLink } from './data.js';
const parser = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
  breaks: true,
  maxNesting: 40,
});
parser.validateLink = (url) => !!safeLink(url);
parser.inline.ruler.before('escape', 'axion_math', (state, silent) => {
  const src = state.src,
    start = state.pos;
  const escaped = src.startsWith('\\(', start),
    open = escaped ? '\\(' : '$';
  if (!src.startsWith(open, start) || (!escaped && /[\s$]/.test(src[start + 1] || ' ')))
    return false;
  const close = escaped ? '\\)' : '$',
    end = src.indexOf(close, start + open.length);
  if (end <= start + open.length || src.slice(start, end).includes('\n')) return false;
  if (!silent) state.push('math_inline', '', 0).content = src.slice(start + open.length, end);
  state.pos = end + close.length;
  return true;
});
parser.block.ruler.before('fence', 'axion_math_block', (s, start, end, silent) => {
  const line = (i) => s.src.slice(s.bMarks[i] + s.tShift[i], s.eMarks[i]).trim();
  const first = line(start);
  const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : '';
  if (!open) return false;
  const close = open === '$$' ? '$$' : '\\]';
  let i = start,
    expr = first.slice(2);
  if (!expr.endsWith(close)) {
    while (++i < end) {
      const next = line(i);
      expr += '\n' + next;
      if (next.endsWith(close)) break;
    }
    if (i === end) return false;
  }
  if (silent) return true;
  s.push('math_block', '', 0).content = expr.slice(0, -2).trim();
  s.line = i + 1;
  return true;
});
parser.block.ruler.before('paragraph', 'axion_details', (s, start, end, silent) => {
  const line = (i) => s.src.slice(s.bMarks[i] + s.tShift[i], s.eMarks[i]).trim();
  if (line(start) !== '<details>' || start + 2 >= end) return false;
  const match = line(start + 1).match(/^<summary>([^<>]{1,200})<\/summary>$/);
  if (!match) return false;
  let i = start + 2;
  while (i < end && line(i) !== '</details>') i++;
  if (i === end) return false;
  if (silent) return true;
  const t = s.push('safe_details', '', 0);
  t.info = match[1];
  t.content = s.getLines(start + 2, i, 0, false);
  s.line = i + 1;
  return true;
});

export const parse = (text) => parser.parse(text, {});
