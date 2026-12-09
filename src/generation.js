import { el, preference } from './ui.js';
import {
  author,
  activityInfo,
  activityPanel,
  reasoningPanel,
  cleanSources,
  seconds,
} from './messages.js';
import { Reveal } from './stream.js';
import { LiveMarkdown } from './markdown.js';
import { readEvents } from './service.js';
export async function generate({ service, target, payload, message, signal, host }) {
  const start = performance.now(),
    elapsed = () => Math.round(performance.now() - start);
  const box = el('article', 'message assistant enter'),
    body = el('div', 'body');
  const activity = activityPanel([]),
    reasoning = reasoningPanel('', 0);
  box.dataset.generating = 'true';
  box.append(author(), activity.box, reasoning.box, body);
  host.append(box);
  reasoning.box.hidden = true;
  activity.title.setAttribute('role', 'status');
  const dot = el('i', 'live-dot');
  activity.toggle.prepend(dot);
  const live = new LiveMarkdown(body),
    reasonText = new Text();
  reasoning.display.append(reasonText);
  const reduce =
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.reduce === 'true';
  const style = reduce ? 'instant' : preference('stream', 'smooth');
  const answer = new Reveal(
    (s) => live.append(s),
    () => live.reset(),
    style,
  );
  const thought = new Reveal(
    (s) => reasonText.appendData(s),
    () => {
      reasonText.data = '';
    },
    style,
  );
  let done = false,
    thinkingAt = null,
    thinkingTotal = 0,
    last = '',
    reasonOpen = false;
  message.activity = [];
  function record(label, detail = '') {
    const key = label + '\n' + detail;
    if (last === key) return;
    last = key;
    const entry = { label, detail, ms: elapsed() };
    // Keep the first event and the newest events for exceptionally long research.
    if (message.activity.length === 256) {
      message.activity.splice(1, 1);
      activity.content.querySelector('li:nth-child(2)')?.remove();
    }
    message.activity.push(entry);
    activity.add(entry);
  }
  function thinking(active) {
    if (active && thinkingAt === null) {
      thinkingAt = elapsed();
      reasoning.title.textContent = 'Axion размышляет';
    }
    if (!active && thinkingAt !== null) {
      thinkingTotal += elapsed() - thinkingAt;
      thinkingAt = null;
      reasoning.title.textContent = 'Рассуждение';
      reasoning.end.textContent = seconds(thinkingTotal);
      thought.finish();
      if (reasonOpen) {
        reasoning.open(false);
        reasonOpen = false;
      }
    }
  }
  function update(key, value, snapshot) {
    if (typeof value !== 'string') return;
    const engine = key === 'reason' ? thought : answer,
      previous = message[key];
    if ((snapshot ? 0 : previous.length) + value.length > 8 * 1024 * 1024)
      throw Error('Превышен лимит размера ответа.');
    if (snapshot) {
      if (value.startsWith(previous)) engine.push(value.slice(previous.length));
      else engine.replace(value);
      message[key] = value;
    } else {
      message[key] += value;
      engine.push(value);
    }
  }
  const sources = new Map();
  const cloudNames = {
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
    'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
    'gemma-4-26b-a4b-it': 'Gemma 4 26B-A4B',
    'gemma-4-31b-it': 'Gemma 4 31B',
    'glm-4.7-flash': 'GLM-4.7-Flash Instant',
    'glm-4.7-flash-thinking': 'GLM-4.7-Flash Thinking',
  };
  let cloudName = 'Gemini 3.5 Flash-Lite';
  function receive(e) {
    if (done || !e || typeof e !== 'object') return;
    if (e.type === 'error') throw Error('Сервер сообщил об ошибке генерации.');
    if (e.type === 'start') {
      if (target.provider === 'gemini' && Object.hasOwn(cloudNames, e.model)) cloudName = cloudNames[e.model];
      record('Подготовка контекста', target.provider === 'gemini' ? cloudName : '');
      return;
    }
    for (const s of cleanSources(e.sources)) sources.set(s.url, s);
    if (e.type === 'tool' || e.role === 'tool' || e.channel === 'tool' || e.tool_calls) {
      thinking(false);
      const info = activityInfo(e);
      record(info?.label || 'Выполнение инструмента', info?.detail);
      return;
    }
    if (e.type === 'delta' || e.type === 'snapshot' || e.type === 'done') {
      const snapshot = e.type !== 'delta';
      if (typeof e.reason === 'string' && (snapshot || e.reason)) {
        if (e.reason && !message.reason) {
          reasoning.box.hidden = false;
          reasonOpen = true;
          reasoning.open(true);
        }
        if (e.reason && !e.content && e.type !== 'done') {
          thinking(true);
          record('Рассуждение');
        }
        update('reason', e.reason, snapshot);
        reasoning.box.hidden = !message.reason;
      }
      if (typeof e.content === 'string' && (snapshot || e.content)) {
        if (e.content) {
          thinking(false);
          record('Формирование ответа');
        }
        update('content', e.content, snapshot);
      }
      if (e.type === 'done') {
        done = true;
        thinking(false);
        message.artifacts = (Array.isArray(e.artifacts) ? e.artifacts : [])
          .filter((f) => f && typeof f === 'object')
          .map((f) => ({
            id: f.id,
            name: f.name,
            size: f.size ?? f.bytes,
            type: f.type,
            instance: target.instance,
          }));
        message.meta = [
          target.provider === 'gemini' ? (Object.hasOwn(cloudNames, e.model) ? cloudNames[e.model] : cloudName) : '',
          Number.isFinite(e.tokens) ? e.tokens + ' ток.' : '',
          Number.isFinite(e.tps) ? e.tps.toFixed(1) + ' ток/с' : '',
          Number.isFinite(e.total_s) ? seconds(e.total_s * 1000) : '',
        ]
          .filter(Boolean)
          .join(' · ');
        message.incomplete = !!e.hit_limit || !message.content;
        record('Завершено');
      }
    } else {
      const info = activityInfo(e);
      if (info) {
        thinking((e.stage || e.state || e.type) === 'thinking');
        record(info.label, info.detail);
      }
    }
  }
  const timer = setInterval(() => {
    activity.end.textContent = seconds(elapsed());
    if (thinkingAt !== null)
      reasoning.end.textContent = seconds(thinkingTotal + elapsed() - thinkingAt);
  }, 250);
  const flush = () => {
    answer.finish();
    thought.finish();
  };
  signal.addEventListener('abort', flush, { once: true });
  try {
    record('Подключение');
    const response = await service.api(
      '/api/chat',
      { method: 'POST', body: JSON.stringify(payload), signal },
      target,
    );
    await readEvents(
      response,
      (e) => {
        receive(e);
        return done;
      },
      signal,
    );
    if (!done) throw Error('Соединение прервалось до завершения ответа.');
  } catch (e) {
    message.incomplete = true;
    record(signal.aborted && signal.reason !== 'server' ? 'Остановлено' : 'Ошибка');
    throw e;
  } finally {
    signal.removeEventListener('abort', flush);
    clearInterval(timer);
    thinking(false);
    flush();
    dot.remove();
    message.thinkingMs = thinkingTotal;
    message.sources = [...sources.values()];
  }
}
