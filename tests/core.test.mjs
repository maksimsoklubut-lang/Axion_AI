import test from 'node:test';
import assert from 'node:assert/strict';
import {
  trustedOrigin,
  safeLink,
  lease,
  sameTarget,
  dateGroup,
  importedChats,
  requestMessages,
} from '../src/data.js';
import { readEvents } from '../src/service.js';
import { segments, Reveal } from '../src/stream.js';
const config = { allowedTunnelHosts: ['compute.example'], allowedTunnelSuffixes: ['.gradio.live'] };
test('discovery admits only fresh, named HTTPS origins from the configured publisher', () => {
  const now = Date.now(),
    row = {
      endpoint: 'https://compute.example',
      instance: 'run',
      heartbeat: new Date(now).toISOString(),
    };
  assert.equal(lease(row, config, now).base, row.endpoint);
  for (const endpoint of [
    'http://compute.example',
    'https://compute.example:444',
    'https://compute.example/path',
    'https://other.example',
    'https://notgradio.live',
    'https://compute.example?x=1',
  ])
    assert.equal(trustedOrigin(endpoint, config), null);
  for (const offset of [-45000, 61000])
    assert.equal(
      lease({ ...row, heartbeat: new Date(now + offset).toISOString() }, config, now),
      null,
    );
  assert.equal(lease({ ...row, instance: null }, config, now), null);
  assert.equal(lease({ ...row, heartbeat: 'unknown' }, config, now), null);
  assert.equal(trustedOrigin('https://abc.gradio.live', config), 'https://abc.gradio.live');
  assert.equal(safeLink('data:text/plain,example'), null);
  assert.equal(sameTarget({ instance: '1', base: 'a' }, { instance: '1', base: 'b' }), false);
});
test('date groups use calendar days across month boundaries and retain undated legacy chats', () => {
  const day = new Date(2026, 1, 1, 3);
  assert.deepEqual(
    [1, 0, -6, -10, -40].map((n) => dateGroup(new Date(2026, 1, n, 22), day)),
    ['Сегодня', 'Вчера', 'Предыдущие 7 дней', 'Предыдущие 30 дней', 'Ранее'],
  );
  assert.equal(dateGroup(undefined, day), 'Без даты');
});
test('imports allocate new identities and keep downloadable handles bound to their original account', () => {
  const original = {
    id: 'old',
    revision: 4,
    title: 'Привет',
    messages: [
      {
        role: 'assistant',
        content: 'Ответ',
        reason: 'Причина',
        artifacts: [{ id: 'internal', name: 'file.csv', instance: 'other' }],
      },
    ],
  };
  const [a, b] = importedChats([original, original]);
  assert.notEqual(a.id, b.id);
  assert.equal(a.revision, 0);
  assert.deepEqual(a.messages[0].artifacts, [{ name: 'file.csv', size: undefined, type: '' }]);
  assert.throws(() =>
    importedChats([{ title: 'x', messages: [{ role: 'system', content: 'text' }] }]),
  );
});
test('backend context keeps the established shape, excludes partial answers and stale attachments', () => {
  const messages = [
    { role: 'assistant', content: 'first' },
    { role: 'user', content: 'old' },
    { role: 'assistant', content: 'partial', incomplete: true },
    {
      role: 'user',
      content: 'new',
      attachments: [
        { id: 'a', instance: 'a' },
        { id: 'b', instance: 'b' },
      ],
    },
  ];
  assert.deepEqual(requestMessages(messages, { instance: 'b' }), [
    { role: 'user', content: 'new', attachment_ids: ['b'] },
  ]);
});
test('NDJSON accepts split UTF-8 bytes, CRLF and an unterminated final record', async () => {
  const rows = [
      { type: 'delta', content: 'Привет 👩🏽‍💻' },
      { type: 'done', reason: 'Завершено' },
    ],
    bytes = new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\r\n'));
  const stream = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const seen = [];
  await readEvents(new Response(stream), (e) => seen.push(e), new AbortController().signal);
  assert.deepEqual(seen, rows);
});
test('reveal preserves Cyrillic, flags, combining marks, emoji families and surrogate splits', () => {
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const value = 'Привет, е\u0301 👩🏽‍💻 👨‍👩‍👧‍👦 🇷🇺!\r\n';
  let output = '',
    chunks = [];
  const r = new Reveal(
    (s) => {
      output += s;
      chunks.push(s);
    },
    () => {
      output = '';
      chunks = [];
    },
    'smooth',
    () => 0,
  );
  for (let i = 0; i < value.length; i++) {
    r.push(value[i]);
    r.tick(1000 + i);
  }
  r.finish();
  assert.equal(output, value);
  const boundaries = new Set([0]);
  let pos = 0;
  for (const s of segments(value)) {
    pos += s.length;
    boundaries.add(pos);
  }
  let n = 0;
  for (const chunk of chunks) {
    n += chunk.length;
    assert.ok(boundaries.has(n), 'reveal ended inside a grapheme');
  }
  r.replace('исходное');
  r.replace('итог 👋');
  r.finish();
  assert.equal(output, 'итог 👋');
});
test('large bursts have bounded pending queues and stop flushes synchronously in every mode', () => {
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const value = 'слово / answer 🧠\n'.repeat(9500);
  for (const style of ['instant', 'smooth', 'natural', 'slow']) {
    let output = '';
    const renderer = new Reveal(
      (s) => (output += s),
      () => (output = ''),
      style,
    );
    renderer.push(value);
    assert.ok(renderer.pending <= 2048);
    renderer.finish();
    assert.equal(output, value);
  }
});
