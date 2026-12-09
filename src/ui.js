export const $ = (id) => document.getElementById(id);
export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'glyph ' + cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', 'assets/icons.svg#' + name);
  svg.append(use);
  return svg;
}
export function button(label, name, cls = 'icon-button') {
  const b = el('button', cls);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  if (name) b.append(icon(name));
  return b;
}
export function notify(message) {
  const bar = $('notice');
  $('noticeText').textContent = message;
  bar.hidden = !message;
}
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = String(filename || 'axion').replace(/[\\/\u0000-\u001f]/g, '_');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
export function copy(text) {
  navigator.clipboard?.writeText(text).then(
    () => notify('Скопировано в буфер обмена.'),
    () => notify('Копирование недоступно в этом браузере.'),
  );
  if (!navigator.clipboard) notify('Копирование недоступно в этом браузере.');
}
export function sizeLabel(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  return bytes >= 1000000
    ? (bytes / 1000000).toFixed(1) + ' МБ'
    : bytes >= 1000
      ? Math.ceil(bytes / 1000) + ' КБ'
      : bytes + ' Б';
}
export function closeDialog(dialog) {
  if (!dialog.open || dialog.dataset.closing) return;
  dialog.dataset.closing = 'true';
  const end = () => {
    delete dialog.dataset.closing;
    dialog.close();
  };
  Promise.allSettled(dialog.getAnimations().map((anim) => anim.finished)).then(end);
}
export function installDialogs() {
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeDialog(dialog);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) closeDialog(dialog);
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        closeDialog(dialog);
    });
  });
}
export function preference(key, fallback) {
  try {
    return localStorage.getItem('axion-pref-' + key) ?? fallback;
  } catch {
    return fallback;
  }
}
export function setPreference(key, value) {
  try {
    localStorage.setItem('axion-pref-' + key, value);
  } catch {
    notify('Браузер не смог сохранить настройку.');
  }
}
