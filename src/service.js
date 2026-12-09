import { lease, sameTarget } from './data.js';
const labels = {
  connecting: 'Подключение',
  offline: 'Сервер выключен',
  online: 'Сервер онлайн',
  busy: 'Сервер занят',
  starting: 'Сервер запускается',
  interrupted: 'Связь прервана',
  reconnecting: 'Переподключение',
};
export class Backend {
  constructor(db, config, account, changed) {
    Object.assign(this, { db, config, account, changed });
    this.state = 'connecting';
    this.target = null;
    this.attempts = 0;
    this.sequence = 0;
    this.onOnline = () => this.poll();
    this.onVisibility = () => {
      if (!document.hidden) this.poll();
    };
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisibility);
  }
  get label() {
    return labels[this.state];
  }
  live() {
    return lease(this.target, this.config);
  }
  resetScope() {
    this.scope = null;
  }
  set(row, state) {
    const moved = !!this.target !== !!row || (!!row && !sameTarget(this.target, row));
    if (moved) this.resetScope();
    this.target = row;
    this.state = state;
    this.changed(moved);
  }
  async poll() {
    clearTimeout(this.timer);
    this.lookup?.abort();
    const lookup = new AbortController();
    this.lookup = lookup;
    const seq = ++this.sequence;
    const timeout = setTimeout(() => lookup.abort(), 10000);
    if (this.attempts) this.set(null, 'reconnecting');
    try {
      const { data, error } = await this.db
        .from('axion_pages_server')
        .select('endpoint,instance,heartbeat,vision,max_tokens')
        .eq('id', 1)
        .abortSignal(lookup.signal)
        .maybeSingle();
      if (seq !== this.sequence) return;
      if (error) throw Error();
      const next = lease(data, this.config);
      this.attempts = 0;
      this.set(next, next ? 'online' : 'offline');
      clearTimeout(this.expiry);
      if (next)
        this.expiry = setTimeout(
          () => {
            if (!this.live()) this.set(null, 'offline');
          },
          Math.max(1, Date.parse(next.heartbeat) + 45000 - Date.now()),
        );
    } catch {
      if (seq !== this.sequence) return;
      this.attempts++;
      this.set(null, 'interrupted');
    } finally {
      clearTimeout(timeout);
      if (seq === this.sequence && this.attempts < 6) {
        this.timer = setTimeout(
          () => this.poll(),
          this.attempts
            ? Math.min(60000, 1500 * 2 ** (this.attempts - 1))
            : document.hidden
              ? 30000
              : 15000,
        );
      }
    }
  }
  async api(path, options = {}, target = this.target) {
    const context = this.account();
    const valid = () =>
      context.owner && this.account().epoch === context.epoch && sameTarget(target, this.live());
    if (!valid()) throw Error('Сервер или аккаунт изменился. Повторите действие.');
    const { data, error } = await this.db.auth.getSession();
    if (error || !valid() || data.session?.user.id !== context.owner)
      throw Error('Для продолжения войдите снова.');
    const headers = {
      Authorization: 'Bearer ' + data.session.access_token,
      'ngrok-skip-browser-warning': '1',
    };
    if (options.body) headers['Content-Type'] = 'application/json';
    if (options.method === 'POST') {
      if (
        !this.scope ||
        this.scope.epoch !== context.epoch ||
        !sameTarget(this.scope.target, target)
      ) {
        const response = await this.api('/api/account', { signal: options.signal }, target);
        const { scope } = await response.json();
        if (!valid() || typeof scope !== 'string' || !scope)
          throw Error('Не удалось подтвердить сессию сервера.');
        this.scope = { value: scope, target, epoch: context.epoch };
      }
      headers['X-Axion-Session'] = this.scope.value;
    }
    if (!valid()) throw Error('Адрес сервера устарел.');
    options.signal?.throwIfAborted();
    let response;
    try {
      response = await fetch(target.base + path, {
        ...options,
        headers,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      if (!options.signal?.aborted && valid()) this.set(null, 'interrupted');
      throw e;
    }
    if (!valid()) {
      await response.body?.cancel();
      throw Error('Сервер или аккаунт изменился.');
    }
    if (!response.ok) {
      if (response.status === 429) this.set(target, 'busy');
      if (response.status === 503) {
        const body = await response.json().catch(() => ({}));
        if (body.status === 'starting' || body.code === 'server_starting')
          this.set(target, 'starting');
      }
      throw Error(
        response.status === 401
          ? 'Сессия истекла. Войдите снова.'
          : 'Сервер вернул HTTP ' + response.status + '.',
      );
    }
    return response;
  }
}
export async function readEvents(response, onEvent, signal) {
  if (!response.body) throw Error('Поток ответа недоступен.');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let remainder = '';
  const parse = (line) => line.trim() && onEvent(JSON.parse(line)) === true;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (remainder + decoder.decode(value, { stream: true })).split('\n');
      remainder = lines.pop();
      if (remainder.length > 8 * 1024 * 1024) throw Error('Событие превышает допустимый размер.');
      for (const line of lines) if (parse(line)) return;
    }
    parse(remainder + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
