import { el } from '../ui.js';
import { action, group, row } from './components.js';

// A future server adapter must authorize each read and mutation using the current session.
// No admin service is registered by the static client.
export function adminEntry(api, adapter) {
  const button = action('Управление платформой', 'server', async () => {
    const epoch = api.epoch();
    const dialog = el('dialog', 'workspace-dialog');
    const close = action('Закрыть', 'close', () => dialog.close());
    dialog.setAttribute('aria-label', 'Управление платформой');
    const onAccount = () => {
      if (epoch !== api.epoch()) dialog.close();
    };
    try {
      const report = await adapter.readDiagnostics();
      if (epoch !== api.epoch() || report?.authorized !== true) return;
      const panel = group('Управление платформой');
      for (const [key, label] of [
        ['servers', 'Серверы'],
        ['models', 'Модели'],
        ['quotas', 'Квоты'],
        ['errors', 'Ошибки API'],
        ['flags', 'Feature Flags'],
        ['diagnostics', 'Диагностика'],
      ]) {
        const entries = report[key];
        panel.append(el('h3', '', label));
        if (!Array.isArray(entries) || !entries.length) panel.append(el('p', '', 'Нет данных'));
        else
          for (const entry of entries.slice(0, 100))
            panel.append(row(String(entry.name), String(entry.value), 'activity'));
      }
      dialog.append(panel, close);
      document.body.append(dialog);
      document.addEventListener('workspace-route-status', onAccount);
      dialog.addEventListener(
        'close',
        () => {
          document.removeEventListener('workspace-route-status', onAccount);
          dialog.remove();
        },
        { once: true },
      );
      dialog.showModal();
    } catch {
      button.title = 'Сервер не подтвердил доступ.';
    }
  });
  button.disabled = !adapter;
  if (!adapter) {
    button.append(' · недоступно');
    button.title = 'Требуется серверный API проверки прав.';
  }
  return button;
}
