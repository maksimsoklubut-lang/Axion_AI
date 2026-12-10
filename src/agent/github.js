export async function publishResults(db, row, owner, signal) {
  const cfg = window.AXION_CONFIG,
    origin = new URL(cfg.supabaseUrl);
  if (
    cfg.agentGithubEnabled !== true ||
    origin.protocol !== 'https:' ||
    !origin.hostname.endsWith('.supabase.co') ||
    origin.port ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/'
  )
    throw Error('Интеграция GitHub не настроена.');
  async function request(extra) {
    signal.throwIfAborted();
    const { data, error } = await db.auth.getSession();
    if (error || data.session?.user.id !== owner) throw Error('Аккаунт изменился.');
    signal.throwIfAborted();
    const r = await fetch(origin.origin + '/functions/v1/agent-github', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      headers: {
        Authorization: 'Bearer ' + data.session.access_token,
        apikey: cfg.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ task: row.id, rev: row.rev, ...extra }),
    });
    if (!r.ok)
      throw Error(
        'GitHub не подтвердил операцию. Проверьте доступ, конфигурацию и состояние ветки.',
      );
    return r.json();
  }
  const preview = await request({ action: 'prepare' });
  signal.throwIfAborted();
  if (
    preview.repo.toLowerCase() !== row.state.permissions.repo.toLowerCase() ||
    !Array.isArray(preview.paths)
  )
    throw Error('Репозиторий изменился.');
  if (
    !confirm(
      'Создать ветку axion/result-' +
        row.id +
        ' и черновик Pull Request в ' +
        preview.repo +
        '? Репозиторий может автоматически запустить свои проверки.\n\n' +
        preview.paths.map((f) => f.path + ' · ' + f.size + ' Б').join('\n'),
    )
  )
    return;
  const result = await request({ action: 'publish', confirm: true, challenge: preview.challenge });
  signal.throwIfAborted();
  if (!Number.isSafeInteger(result.number) || result.number < 1)
    throw Error('Неверный номер Pull Request.');
  return 'https://github.com/' + preview.repo + '/pull/' + result.number;
}
