const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function artifacts(task: any, repo: string) {
  if (
    !uuid.test(task.id) ||
    task.state?.status !== 'completed' ||
    task.state.permissions?.repo?.toLowerCase() !== repo.toLowerCase()
  )
    throw Error('task_not_publishable');
  const files = [];
  let total = 0;
  const outputs = task.state.outputs;
  if (!Array.isArray(outputs) || !outputs.length || outputs.length > 8)
    throw Error('invalid_outputs');
  for (const name of outputs) {
    if (
      typeof name !== 'string' ||
      name.length > 100 ||
      !/^(?:[\p{L}\p{N}_ -]+\/)*[\p{L}\p{N}_ -]+\.(?:md|json|csv|txt)$/u.test(name)
    )
      throw Error('documents_only');
    const f = Object.hasOwn(task.state.files, name) ? task.state.files[name] : null;
    if (f?.encoding !== 'utf8' || typeof f.data !== 'string') throw Error('invalid_file');
    const b = new TextEncoder().encode(f.data);
    total += b.length;
    if (total > 100000) throw Error('too_large');
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
    if (sha !== f.sha256 || f.size !== b.length) throw Error('file_changed');
    files.push({
      path: 'axion-results/' + task.id + '/' + name,
      sha,
      size: b.length,
      content: f.data,
    });
  }
  return files;
}
export async function publish(api: any, repo: string, id: string, files: any[], marker: string) {
  const prefix = '/repos/' + repo,
    branch = 'axion/result-' + id,
    head = repo.split('/')[0] + ':' + branch;
  const repoInfo = await api('GET', prefix);
  const base = repoInfo.default_branch;
  const list = () =>
    api(
      'GET',
      prefix +
        '/pulls?state=all&head=' +
        encodeURIComponent(head) +
        '&base=' +
        encodeURIComponent(base),
    );
  const previous = (await list())[0];
  if (previous) {
    if (!previous.body?.includes(marker)) throw Error('branch_conflict');
    return previous.number;
  }
  const path = prefix + '/git/ref/heads/' + branch;
  const ref = await api('GET', path, undefined, true);
  if (ref) {
    const c = await api('GET', prefix + '/git/commits/' + ref.object.sha);
    if (c.message !== marker) throw Error('branch_conflict');
  } else {
    const refBase = await api(
      'GET',
      prefix + '/git/ref/heads/' + base.split('/').map(encodeURIComponent).join('/'),
    );
    const baseCommit = await api('GET', prefix + '/git/commits/' + refBase.object.sha);
    const tree = await api('POST', prefix + '/git/trees', {
      base_tree: baseCommit.tree.sha,
      tree: files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })),
    });
    const commit = await api('POST', prefix + '/git/commits', {
      message: marker,
      tree: tree.sha,
      parents: [refBase.object.sha],
    });
    await api('POST', prefix + '/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha });
  }
  const compare = await api(
    'GET',
    prefix + '/compare/' + encodeURIComponent(base) + '...' + encodeURIComponent(branch),
  );
  if (compare.files?.length !== files.length || compare.ahead_by !== 1)
    throw Error('branch_conflict');
  for (const f of files) {
    const b = new TextEncoder().encode(f.content);
    const payload = new Uint8Array(await new Blob(['blob ' + b.length + '\0', b]).arrayBuffer());
    const blob = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', payload)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
    if (
      !compare.files.some(
        (x: any) => x.status === 'added' && x.filename === f.path && x.sha === blob,
      )
    )
      throw Error('branch_conflict');
  }
  const pr = await api('POST', prefix + '/pulls', {
    base,
    head: branch,
    title: 'Axion · результаты задачи ' + id.slice(0, 8),
    body: marker,
    draft: true,
  });
  return pr.number;
}
