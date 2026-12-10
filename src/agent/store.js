const TABLE = 'axion_agent_tasks';
function check(result) {
  if (result.error)
    throw Error(
      result.error.code === 'PGRST205' || result.error.code === '42P01'
        ? 'Хранилище агента ещё не подключено. Владелец должен применить axion_agent_v6.sql.'
        : result.error.message?.includes('agent_task_limit')
          ? 'Достигнут предел 100 задач. Удалите завершённые задачи.'
          : 'Не удалось сохранить или прочитать данные агента. Проверьте подключение и доступ.',
    );
  return result.data;
}
export class TaskStore {
  constructor(db, owner, signal) {
    this.db = db;
    this.owner = owner;
    this.signal = signal;
  }
  async authorized() {
    this.signal.throwIfAborted();
    const { data, error } = await this.db.auth.getUser();
    this.signal.throwIfAborted();
    if (error || !this.owner || data.user?.id !== this.owner)
      throw Error('Для агента требуется подтверждённая сессия.');
  }
  query() {
    this.signal.throwIfAborted();
    return this.db.from(TABLE);
  }
  async create(chat, state) {
    const row = {
      id: crypto.randomUUID(),
      owner: this.owner,
      chat_id: chat,
      title: state.goal.slice(0, 150),
      state,
    };
    check(await this.query().insert(row).abortSignal(this.signal));
    return { ...row, rev: 0 };
  }
  async list(chat, projectsOnly = false) {
    let q = this.query().select('id,chat_id,title,updated_at').eq('owner', this.owner);
    if (projectsOnly) q = q.not('state->project', 'is', null);
    if (chat) q = q.eq('chat_id', chat);
    return check(
      await q.order('updated_at', { ascending: false }).limit(100).abortSignal(this.signal),
    );
  }
  async get(id) {
    return check(
      await this.query()
        .select('*')
        .eq('owner', this.owner)
        .eq('id', id)
        .abortSignal(this.signal)
        .single(),
    );
  }
  async commit(row, state) {
    const rev = row.rev + 1;
    const rows = check(
      await this.query()
        .update({ state, rev })
        .eq('id', row.id)
        .eq('owner', this.owner)
        .eq('rev', row.rev)
        .select('rev')
        .abortSignal(this.signal),
    );
    if (rows.length !== 1) throw Error('Задача изменилась в другой вкладке. Откройте её заново.');
    row.rev = rev;
    row.state = state;
  }
  async remove(row) {
    const rows = check(
      await this.query()
        .delete()
        .eq('owner', this.owner)
        .eq('id', row.id)
        .eq('rev', row.rev)
        .select('id')
        .abortSignal(this.signal),
    );
    if (!rows.length) throw Error('Задача уже изменилась.');
  }
  async memory() {
    return (
      check(
        await this.db
          .from('axion_agent_memory')
          .select('note')
          .eq('owner', this.owner)
          .abortSignal(this.signal)
          .maybeSingle(),
      )?.note || ''
    );
  }
  async setMemory(text) {
    if (text.length > 1200) throw Error('Максимум 1200 символов.');
    const table = this.db.from('axion_agent_memory');
    check(
      await (
        text
          ? table.upsert({ owner: this.owner, note: text })
          : table.delete().eq('owner', this.owner)
      ).abortSignal(this.signal),
    );
  }
}
