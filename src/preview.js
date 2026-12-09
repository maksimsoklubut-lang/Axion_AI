// Read generated markup in an inert template. Only text and a small set of
// formatting elements cross into the sandbox. Attributes never cross it.
const tags = new Set(
  'h1 h2 h3 h4 h5 h6 p div span section article header footer strong b em i u s small pre code blockquote ul ol li table thead tbody tfoot tr th td caption br hr'.split(
    ' ',
  ),
);
const discard = new Set(
  'script style link meta base iframe object embed form svg math template noscript'.split(' '),
);
export function htmlPreview(source, name) {
  const input = document.createElement('template');
  input.innerHTML = source;
  const output = document.createElement('template');
  let count = 0;
  function append(parent, node, depth) {
    if (++count > 12000 || depth > 48) return;
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(document.createTextNode(node.data));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || discard.has(node.localName)) return;
    const next = tags.has(node.localName) ? document.createElement(node.localName) : parent;
    if (next !== parent) parent.append(next);
    for (const child of node.childNodes) append(next, child, depth + 1);
  }
  for (const child of input.content.childNodes) append(output.content, child, 0);
  const frame = document.createElement('iframe');
  frame.className = 'preview-frame';
  frame.title = name;
  frame.setAttribute('sandbox', '');
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc =
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'\"><style>body{font:15px/1.6 system-ui;color:#28252e;margin:18px;overflow-wrap:anywhere}pre{overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}</style>" +
    output.innerHTML;
  return frame;
}
