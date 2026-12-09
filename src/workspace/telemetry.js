import { readScoped, saveScoped } from './components.js';
export function recordUsage(scope, event) {
  try {
    const rows = readScoped(scope, 'usage', []);
    rows.push(event);
    saveScoped(scope, 'usage', rows.slice(-180));
  } catch {
    /* Storage is optional for analytics. */
  }
}
