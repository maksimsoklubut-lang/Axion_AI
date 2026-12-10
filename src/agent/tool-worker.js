import { validateCall } from './tools.js';
self.onmessage = async ({ data }) => {
  const { id, tool, args, files, notes, project } = data;
  try {
    const state = { files, notes, project, permissions: {}, sources: [] };
    const t = validateCall(state, { tool, args });
    if (t.permission !== 'project') throw Error('Только операции над файлами проекта.');
    const result = await t.handler(state, args);
    const file = ['file.write', 'file.replace', 'archive.zip'].includes(tool)
      ? { path: args.path, value: state.files[args.path] }
      : null;
    self.postMessage({ id, result, file, project: state.project, notes: state.notes });
  } catch (e) {
    self.postMessage({ id, error: String(e.message || e).slice(0, 400) });
  }
};
