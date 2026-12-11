// Run against an ephemeral PostgreSQL engine: PGLITE_MODULE may point to a local installation.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite(),
  a = '11111111-1111-4111-8111-111111111111',
  b = '22222222-2222-4222-8222-222222222222',
  task = '33333333-3333-4333-8333-333333333333';
try {
  await db.exec(
    `create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values ('${a}'),('${b}');create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated;`,
  );
  const ddl = await readFile(new URL('../supabase/axion_agent_v6.sql', import.meta.url), 'utf8');
  await db.exec(ddl);
  await db.exec(ddl);
  async function login(id) {
    await db.exec('reset role;set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  await login(a);
  await db.query(
    'insert into public.axion_agent_tasks(id,chat_id,title,state) values($1,$1,$2,$3)',
    [task, 'test', JSON.stringify({ files: { 'report.md': 'actual file' } })],
  );
  await db.query("insert into public.axion_agent_memory(note) values('private')");
  let result = await db.query(
    'update public.axion_agent_tasks set rev=rev+1 where id=$1 and rev=0 returning rev',
    [task],
  );
  assert.equal(result.rows[0].rev, 1);
  result = await db.query(
    'update public.axion_agent_tasks set rev=1 where id=$1 and rev=0 returning rev',
    [task],
  );
  assert.equal(result.rows.length, 0);
  await assert.rejects(db.exec('update public.axion_agent_tasks set rev=9'));
  await login(b);
  for (const t of ['axion_agent_tasks', 'axion_agent_memory']) {
    assert.equal((await db.query('select * from public.' + t)).rows.length, 0);
    assert.equal((await db.query('delete from public.' + t + ' returning owner')).rows.length, 0);
  }
  await assert.rejects(
    db.query(
      "insert into public.axion_agent_tasks(id,owner,chat_id,title,state) values(gen_random_uuid(),$1,$2,'foreign','{}')",
      [a, task],
    ),
  );
  await db.exec('reset role;set role anon');
  await assert.rejects(db.exec('select * from public.axion_agent_tasks'));
  await assert.rejects(db.exec('select * from public.axion_agent_memory'));
  await login(a);
  assert.ok(
    (await db.query('select state from public.axion_agent_tasks')).rows[0].state.files['report.md'],
  );
  console.log(
    'PostgreSQL: migration and rerun, owner read/write, revision conflicts, foreign reads/deletes/inserts and guest access passed.',
  );
} finally {
  await db.close();
}
