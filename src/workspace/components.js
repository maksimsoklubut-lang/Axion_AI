import { el, icon, button } from '../ui.js';
export function action(label, glyph, fn, cls = 'ws-button') {
  const b = button(label, glyph, cls);
  b.append(document.createTextNode(label));
  b.onclick = fn;
  return b;
}
export function heading(title, description) {
  const header = el('header', 'ws-heading');
  header.append(el('h1', '', title));
  if (description) header.append(el('p', '', description));
  return header;
}
export function empty(title, text, glyph = 'archive') {
  const box = el('div', 'ws-empty');
  box.append(icon(glyph), el('strong', '', title));
  if (text) box.append(el('p', '', text));
  return box;
}
export function field(label, choices, value) {
  const wrap = el('label', 'ws-field'),
    name = el('span', '', label);
  const control = Array.isArray(choices)
    ? el('select')
    : el(choices === 'textarea' ? 'textarea' : 'input');
  if (Array.isArray(choices)) for (const choice of choices) control.add(new Option(choice, choice));
  else if (choices !== 'textarea') control.type = choices || 'text';
  if (value !== undefined) control.value = value;
  wrap.append(name, control);
  return { wrap, control };
}
export function group(title) {
  const box = el('section', 'ws-group');
  box.append(el('h2', '', title));
  return box;
}
export function row(title, detail, glyph, fn) {
  const item = el(fn ? 'button' : 'div', 'ws-row');
  if (fn) {
    item.type = 'button';
    item.onclick = fn;
  }
  const words = el('span');
  words.append(el('strong', '', title));
  if (detail) words.append(el('small', '', detail));
  item.append(icon(glyph), words);
  if (fn) item.append(icon('right'));
  return item;
}
export function readScoped(scope, key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('axion-v5:' + scope + ':' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function saveScoped(scope, key, value) {
  localStorage.setItem('axion-v5:' + scope + ':' + key, JSON.stringify(value));
}
