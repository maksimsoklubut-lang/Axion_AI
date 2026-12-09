import { parse } from './parser.js';
const requests = new Map();
self.onmessage = ({ data: { job, text, cancel } }) => {
  if (cancel) {
    requests.delete(job);
    return;
  }
  try {
    if (text !== undefined) requests.set(job, { tokens: parse(text), offset: 0 });
    const request = requests.get(job);
    if (!request) return;
    const tokens = request.tokens.slice(request.offset, request.offset + 600);
    request.offset += tokens.length;
    const done = request.offset === request.tokens.length;
    self.postMessage({ job, tokens, done });
    if (done) requests.delete(job);
  } catch {
    requests.delete(job);
    self.postMessage({ job, failed: true });
  }
};
