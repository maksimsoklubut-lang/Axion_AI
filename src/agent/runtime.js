import { registry, allowed, validateCall, approvalNeeded, verifyFiles, fileName } from './tools.js';
export const profiles = { eco: 5, balanced: 15, advanced: 30 };
export function budget(profile, custom = 5, overrides = {}) {
  const n = profile === 'custom' ? Number(custom) : profiles[profile];
  if (!Number.isInteger(n) || n < 1 || n > 30) throw Error('Выберите от 1 до 30 итераций.');
  const limits = { steps: n, requests: n, tokens: n * 10000, timeMs: Math.min(900000, n * 60000) };
  if (profile === 'custom')
    for (const [key, min] of [
      ['requests', 1],
      ['tokens', 1000],
      ['timeMs', 10000],
    ]) {
      if (overrides[key] === undefined || overrides[key] === '') continue;
      const value = Number(overrides[key]);
      if (!Number.isInteger(value) || value < min || value > limits[key])
        throw Error('Предел ' + key + ' должен быть от ' + min + ' до ' + limits[key] + '.');
      limits[key] = value;
    }
  return limits;
}
export function initial(goal, limits, permissions, model, previous) {
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 4000)
    throw Error('Задача должна содержать от 1 до 4000 символов.');
  const required = [
    ...new Set(
      (goal.match(/[\p{L}\p{N}_-]+\.(?:json|csv|txt|md|zip|js|py|html)\b/giu) || []).filter(
        (n) => !previous?.files?.[n],
      ),
    ),
  ];
  return {
    goal,
    limits,
    permissions,
    model,
    status: 'planning',
    plan: [],
    outputs: [],
    required,
    files: structuredClone(previous?.files || {}),
    notes: previous?.notes || '',
    project: structuredClone(previous?.project || null),
    sources: [],
    log: [],
    cache: [],
    pending: null,
    usage: { iterations: 0, requests: 0, reserved: 0, reported: 0, measured: 0, elapsed: 0 },
    until: 0,
    touched: 0,
    issue: '',
    summary: '',
    repeats: [],
    formatErrors: 0,
  };
}
class CheckpointError extends Error {}

// Old v6 checkpoints also record formatErrors, so they can be handed off safely.
export function needsAlternate(s) {
  return (
    s.status === 'failed' &&
    s.formatErrors >= 3 &&
    !s.pending &&
    s.usage.requests < s.limits.requests &&
    s.usage.iterations < s.limits.steps &&
    s.usage.elapsed < s.limits.timeMs &&
    s.usage.reserved < s.limits.tokens
  );
}
export function terminal(s) {
  return (
    s.status === 'completed' ||
    s.status === 'cancelled' ||
    (s.status === 'failed' && !needsAlternate(s))
  );
}
export function acceptsModel(s, id) {
  return (
    !needsAlternate(s) || Boolean(id && id !== 'auto' && id !== s.model && id !== s.actualModel)
  );
}
export function resumable(s) {
  return !terminal(s) && s.until <= Date.now();
}
function strings(list, max, limit) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.length <= max &&
    list.every((v) => typeof v === 'string' && v.trim() && v.length <= limit) &&
    new Set(list).size === list.length
  );
}
function proposal(value, state) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !['plan', 'outputs', 'step', 'tool', 'args'].includes(k))
  )
    throw Error('Неизвестный формат действия.');
  const { plan, outputs, step, tool, args } = value;
  if (
    !strings(plan, 12, 120) ||
    !strings(outputs, 8, 100) ||
    !Number.isInteger(step) ||
    step < 1 ||
    step > plan.length ||
    typeof tool !== 'string'
  )
    throw Error('Нужны plan, outputs, step (с 1), tool и args.');
  outputs.forEach(fileName);
  if (state.outputs.some((f) => !outputs.includes(f)))
    throw Error('Сохраните объявленные результаты.');
  if (state.required.some((f) => !outputs.some((p) => p === f || p.endsWith('/' + f))))
    throw Error('Включите запрошенные файлы: ' + state.required.join(', '));
  if (tool === 'finish') {
    if (
      !args ||
      Object.keys(args).length !== 1 ||
      typeof args.summary !== 'string' ||
      !args.summary.trim() ||
      args.summary.length > 1200
    )
      throw Error('Нужен краткий summary.');
  } else validateCall(state, value);
  return value;
}
export function catalog(s) {
  return [...registry.values()]
    .filter((t) => allowed(t, s))
    .map((t) => [t.id, t.description, t.schema]);
}
export function context(s, memory) {
  // Match by label because replanning can change the order of earlier steps.
  const confirmed = new Set(s.log.filter((e) => e.ok).map((e) => e.label));
  return {
    goal: s.goal,
    plan: s.plan,
    completedSteps: s.plan.flatMap((label, index) => (confirmed.has(label) ? [index + 1] : [])),
    outputs: s.outputs,
    required: s.required,
    project: s.project,
    projectNote: s.notes,
    personalNote: memory || '',
    files: Object.entries(s.files).map(([name, f]) => [name, f.size]),
    observations: s.log.slice(-5).map((e) => ({
      step: e.step,
      tool: e.tool,
      ok: e.ok,
      data: JSON.stringify(e.result).slice(0, 1250),
    })),
    sources: s.sources.slice(-4),
    remaining: s.limits.requests - s.usage.requests,
    lastError: s.issue,
  };
}
function signature(call) {
  return JSON.stringify([
    call.tool,
    Object.entries(call.args).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}
function entry(s, call, ok, result) {
  s.log.push({
    time: new Date().toISOString(),
    step: call.step,
    label: s.plan[call.step - 1] || '',
    tool: call.tool,
    model: call.model || s.actualModel || s.model,
    ok,
    result,
  });
}
function delay(ms, signal) {
  return new Promise((ok, no) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      no(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      ok();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
export async function execute({
  row,
  store,
  provider,
  model,
  memory = '',
  signal,
  onUpdate = () => {},
  approved = false,
  runTool = (t, s, args, signal) => t.handler(s, args, signal),
}) {
  let s = structuredClone(row.state);
  if (!resumable(s)) throw Error('Эта задача завершена или занята другим исполнителем.');
  if (!acceptsModel(s, model)) throw Error('Для продолжения выберите другую модель.');
  approved = approved === true && s.status === 'waiting_for_approval' && Boolean(s.pending);
  if (s.status === 'waiting_for_approval' && !approved) return s;
  delete s.nextModel;
  if (model && model !== s.model) {
    s.modelHistory = [
      ...(s.modelHistory || []),
      {
        from: s.model,
        to: model,
        afterRequests: s.usage.requests,
        at: new Date().toISOString(),
      },
    ].slice(-30);
    if (s.pending && !s.pending.model) s.pending.model = s.actualModel || s.model;
    s.model = model;
    s.actualModel = '';
    s.formatErrors = 0;
    s.issue = '';
  }
  let tick = Date.now();
  if (s.until && s.touched)
    s.usage.elapsed += Math.max(0, Math.min(s.until, Date.now()) - s.touched);
  async function checkpoint(status, release = false) {
    const now = Date.now();
    s.usage.elapsed += Math.max(0, now - tick);
    tick = now;
    s.touched = now;
    s.status = status;
    s.until = release ? 0 : now + 65000;
    try {
      await store.commit(row, structuredClone(s));
    } catch (error) {
      // A stale executor must not attempt a second write from its catch handler.
      throw new CheckpointError(error.message, { cause: error });
    }
    onUpdate(row);
  }
  const limit = (reason) => {
    throw new RangeError(reason);
  };
  const remaining = () => s.limits.timeMs - s.usage.elapsed - (Date.now() - tick);
  function timeForWork() {
    signal.throwIfAborted();
    const ms = remaining();
    if (ms <= 0) limit('Исчерпано время задачи.');
    if (s.until <= Date.now()) throw Error('Срок выполнения шага истёк. Откройте задачу заново.');
    return ms;
  }
  await checkpoint(s.pending ? 'running' : s.plan.length ? 'running' : 'planning');
  try {
    while (true) {
      signal.throwIfAborted();
      if (remaining() <= 0) limit('Исчерпано время задачи.');
      if (!s.pending) {
        if (s.usage.requests >= s.limits.requests || s.usage.iterations >= s.limits.steps)
          limit('Достигнут предел запросов или итераций.');
        const msg = provider.prepare(s, memory);
        const reserve = new TextEncoder().encode(msg).length + provider.maxOutput + 512;
        if (s.usage.reserved + reserve > s.limits.tokens) limit('Достигнут бюджет токенов.');
        s.usage.requests++;
        s.usage.iterations++;
        s.usage.reserved += reserve;
        await checkpoint(s.plan.length ? 'running' : 'planning');
        let reqSignal,
          reply,
          dispatched = false;
        try {
          const timeout = Math.min(50000, timeForWork());
          reqSignal = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
          dispatched = !provider.reportsDispatch;
          reply = await provider.next(msg, reqSignal, () => {
            dispatched = true;
          });
        } catch (error) {
          // Refund only a proven pre-dispatch failure. A lost response stays spent.
          if (!dispatched) {
            s.usage.requests--;
            s.usage.iterations--;
            s.usage.reserved -= reserve;
          }
          throw error;
        }
        timeForWork();
        reqSignal.throwIfAborted();
        if (Number.isFinite(reply.tokens)) {
          s.usage.reported += reply.tokens;
          s.usage.measured++;
        }
        s.actualModel = reply.model || s.actualModel;
        try {
          const call = proposal(JSON.parse(reply.text), s);
          s.formatErrors = 0;
          s.plan = call.plan;
          s.outputs = call.outputs;
          s.pending = {
            step: call.step,
            tool: call.tool,
            args: call.args,
            model: reply.model || s.model,
          };
        } catch (error) {
          // JSON.parse errors can include private fragments of the provider response.
          s.issue =
            error instanceof SyntaxError
              ? 'Модель вернула ответ в неверном формате. Требуется JSON.'
              : String(error.message).slice(0, 400);
          if (++s.formatErrors >= 3)
            throw Error('Провайдер трижды вернул недопустимое действие. ' + s.issue);
          await checkpoint('planning');
          continue;
        }
        const sig = signature(s.pending);
        if (s.repeats.filter((k) => k === sig).length >= 2)
          limit('Обнаружено повторение одного действия.');
        s.repeats.push(sig.length > 300 ? await hashText(sig) : sig);
        if (sig.length > 300 && s.repeats.filter((k) => k === s.repeats.at(-1)).length > 2)
          limit('Обнаружено повторение одного действия.');
        await checkpoint('running');
      }
      const call = s.pending;
      if (call.tool === 'finish') {
        await checkpoint('verifying');
        try {
          const saved = await store.get(row.id);
          if (saved.rev !== row.rev) throw Error('Версия проекта изменилась.');
          await verifyFiles(saved.state);
          if (
            !s.log.some(
              (e) => e.ok && ['file.write', 'file.replace', 'archive.zip'].includes(e.tool),
            )
          )
            throw Error('Требуется подтверждённая запись результата.');
          for (const label of s.plan.slice(0, -1))
            if (!s.log.some((e) => e.ok && e.label === label))
              throw Error('Шаг без подтверждённого результата: ' + label);
          timeForWork();
          s.summary = call.args.summary;
          s.issue = '';
          s.pending = null;
          await checkpoint('completed', true);
          return s;
        } catch (e) {
          if (e instanceof CheckpointError || e instanceof RangeError) throw e;
          signal.throwIfAborted();
          s.issue = e.message;
          entry(s, call, false, { error: s.issue });
          s.pending = null;
          await checkpoint('running');
          continue;
        }
      }
      const tool = validateCall(s, call),
        sig = signature(call);
      const cached = tool.risk === 'external' && s.cache.find((o) => o.key === sig);
      if (approvalNeeded(tool, s, call.args, Boolean(cached)) && !approved) {
        await checkpoint('waiting_for_approval', true);
        return s;
      }
      approved = false;
      await checkpoint('tool_call');
      const copy = structuredClone(s);
      const toolTime = Math.min(tool.timeout, timeForWork());
      try {
        const bounded = AbortSignal.any([signal, AbortSignal.timeout(toolTime)]);
        let result = cached?.result;
        if (!cached) {
          try {
            result = await runTool(tool, copy, call.args, bounded);
          } catch (e) {
            if (
              tool.risk !== 'external' ||
              !/HTTP 50[234]|Failed to fetch|NetworkError/.test(e.message)
            )
              throw e;
            await delay(400, bounded);
            result = await runTool(tool, copy, call.args, bounded);
          }
        }
        bounded.throwIfAborted();
        s = copy;
        if (!cached && tool.risk === 'external') {
          s.cache.push({ key: sig, result });
          s.cache = s.cache.slice(-5);
        }
        entry(s, call, true, result);
        s.issue = '';
      } catch (e) {
        signal.throwIfAborted();
        s.issue = String(e.message).slice(0, 400);
        entry(s, call, false, { error: s.issue });
      }
      s.pending = null;
      await checkpoint('running');
    }
  } catch (e) {
    if (e instanceof CheckpointError) throw e;
    if (signal.aborted) {
      s.issue = signal.reason === 'server' ? 'Связь с сервером прервалась.' : '';
      await checkpoint(signal.reason === 'cancel' ? 'cancelled' : 'paused', true);
    } else {
      s.issue = String(e.message || e).slice(0, 500);
      await checkpoint(e instanceof RangeError || s.formatErrors >= 3 ? 'failed' : 'paused', true);
    }
    return s;
  }
}
async function hashText(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes)).join('.');
}
