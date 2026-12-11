// One foreground executor per task per origin. Database revisions also guard other devices.
export async function inTaskQueue(id, signal, work) {
  signal.throwIfAborted();
  if (!globalThis.navigator?.locks) return work();
  return navigator.locks.request(
    'axion-task-' + id,
    { mode: 'exclusive', ifAvailable: true },
    (lock) => {
      if (!lock) throw Error('Эта задача уже открыта в другой вкладке.');
      signal.throwIfAborted();
      return work();
    },
  );
}
export function localExecutor() {
  let worker;
  return {
    async run(tool, state, args, signal) {
      if (tool.risk === 'external' || typeof Worker === 'undefined')
        return tool.handler(state, args, signal);
      signal.throwIfAborted();
      worker ??= new Worker(new URL('./tool-worker.js', import.meta.url), { type: 'module' });
      const id = crypto.randomUUID();
      return new Promise((ok, no) => {
        const clear = () => {
          worker?.removeEventListener('message', message);
          worker?.removeEventListener('error', error);
          signal.removeEventListener('abort', abort);
        };
        const abort = () => {
          clear();
          worker?.terminate();
          worker = null;
          no(signal.reason);
        };
        const error = () => {
          clear();
          worker?.terminate();
          worker = null;
          no(Error('Исполнитель файлов завершился с ошибкой.'));
        };
        const message = ({ data }) => {
          if (data.id !== id) return;
          clear();
          if (data.error) return no(Error(data.error));
          if (data.file) state.files[data.file.path] = data.file.value;
          if (data.project) state.project = data.project;
          if (typeof data.notes === 'string') state.notes = data.notes;
          ok(data.result);
        };
        worker.addEventListener('message', message);
        worker.addEventListener('error', error);
        signal.addEventListener('abort', abort, { once: true });
        worker.postMessage({
          id,
          tool: tool.id,
          args,
          files: state.files,
          project: state.project,
          notes: state.notes,
        });
      });
    },
    close() {
      worker?.terminate();
      worker = null;
    },
  };
}
