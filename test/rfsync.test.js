// Синхронизация RF из Google-таблицы (rf_sheet_sync): только юнит RF, только найденные приложения,
// статус и ссылки — как в таблице, этапы — только вперёд; людям функция закрыта (вызывает Edge Function).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createBackend } from '../web/src/backend.js';
import { pgliteClient, AUTH_STUB_SQL, actAs } from '../web/src/pglite-client.js';

const SCHEMA = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const UID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function setup() {
  const pg = new PGlite();
  await pg.exec(AUTH_STUB_SQL);
  await pg.exec(SCHEMA);
  const backend = createBackend(pgliteClient(pg));
  const api = async (method, payload, ctx) => {
    const r = await backend.call(method, payload, ctx);
    if (!r.ok) throw Object.assign(new Error(`${method}: ${r.error}`), { code: r.code, data: r.data });
    return r.data;
  };
  api.as = async (person, fn) => {
    await actAs(pg, person ? person.uid : null, person ? person.email : '');
    try { return await fn(); } finally { await actAs(pg, null); }
  };
  api.pg = pg;
  let n = 0;
  api.mk = async (name, access, positionId) => {
    const p = await api('createPerson', { name, email: `p${++n}@x.ru`, access, positionId });
    await pg.query('update people set user_id = $1 where id = $2', [UID(n), p.id]);
    return { ...p, uid: UID(n) };
  };
  return api;
}

const sync = async (api, rows, dry) => (await api.pg.query('select rf_sheet_sync($1::jsonb, $2) as r', [JSON.stringify(rows), dry])).rows[0].r;
const stages = async (api, reqId) => Object.fromEntries((await api.pg.query(
  "select step, status, done_at, assignee_id from tasks where parent_id = $1 and kind = 'stage' and not archived", [reqId])).rows.map(r => [r.step, r]));
const app = async (api, id) => (await api.pg.query('select status, info from apps where id = $1', [id])).rows[0];

test('RF из таблицы: статус, ссылки, этапы вперёд; другой юнит и люди — нет', async () => {
  const api = await setup();
  const ceo = await api.mk('CEO', 'superadmin', 'd_po');
  const pm = await api.mk('PM RF', 'moderator', 'd_po');
  const rm = await api.mk('RM', 'rm', 'd_release');
  const rf = await api('createUnit', { name: 'RF', key: 'RF' });
  const gold = await api('createUnit', { name: 'Gold', key: 'GLD' });
  for (const p of [pm, rm]) await api('setMember', { unitId: rf.id, personId: p.id });
  await api('setMember', { unitId: gold.id, personId: pm.id });
  const mkApp = async (name, unitId) => {
    const { app: a, request } = await api.as(ceo, () => api('createApp', { name, unitId }));
    await api.as(pm, () => api('decomposeRequest', { taskId: request.id }));
    return { a, request };
  };
  const sora = await mkApp('Sora v4', rf.id);
  const lens = await mkApp('Google Lens v2', rf.id);
  const goldApp = await mkApp('Sora v4', gold.id); // тёзка в Gold — не трогаем
  const bare = await api.as(ceo, () => api('createApp', { name: 'Peachy v1', unitId: rf.id })); // запрос не разложен

  const rows = [
    { name: 'AppName' },
    { name: ' Sora   v4 ', status: 'Ready for Realese', development: 'Done', figma: 'https://www.figma.com/design/sora', drive: 'Sora v3' },
    { name: 'google lens v2', status: '', development: '[iOS Dev] - In Progress', meta: 'https://docs.google.com/meta' },
    { name: 'Peachy v1', status: '', development: '[UX/UI] - In Progress' },
    { name: 'Новое в таблице v1', status: 'AppStore', development: 'Done' },
    { name: 'BACKLOG' }, { name: 'Sora v4', status: 'AppStore', development: 'Done' }, // бэклог не трогаем
    { name: 'HOLD' }, { name: 'Sora v4 (Удален)', status: 'Rejected', development: 'Done' }, { name: 'deleted - Sora v4', status: 'Rejected' },
  ];

  // проверка без изменений: отчёт есть, база та же
  const dry = await sync(api, rows, true);
  assert.equal(dry.dry, true);
  assert.ok(dry.changes.some(c => c.app === 'Sora v4' && c.what === 'статус' && c.to === 'Релиз'));
  assert.ok(dry.changes.some(c => c.app === 'Sora v4' && c.what === 'figma'));
  assert.ok(!dry.changes.some(c => c.what === 'drive'), 'текст без ссылки не пишем');
  assert.deepEqual(dry.unmatched, ['AppName', 'Новое в таблице v1']);
  assert.deepEqual(dry.noRequest.map(x => x.app), ['Peachy v1']);
  assert.equal((await app(api, sora.a.id)).status, 'dev');
  assert.equal((await stages(api, sora.request.id)).design.done_at, '');

  const res = await sync(api, rows, false);
  assert.equal(res.apps, 3);
  // Sora: готово к релизу — все этапы, кроме релиза, закрыты; релиз — RM; статус «Релиз»; Figma из таблицы
  const s1 = await stages(api, sora.request.id);
  for (const [k, v] of Object.entries(s1)) if (k !== 'release') assert.ok(v.done_at, `${k} закрыт`);
  assert.equal(s1.release.done_at, '');
  assert.equal(s1.release.assignee_id, rm.id);
  const a1 = await app(api, sora.a.id);
  assert.equal(a1.status, 'release');
  assert.equal(a1.info.figma, 'https://www.figma.com/design/sora');
  // Lens: iOS в работе — дизайн и графика закрыты, iOS «В работе», остальное как было
  const s2 = await stages(api, lens.request.id);
  assert.ok(s2.design.done_at && s2.art.done_at);
  assert.equal(s2.ios.status, 'in_progress');
  assert.equal(s2.qa.done_at, '');
  // Gold и приложение без этапов не тронуты
  assert.equal((await app(api, goldApp.a.id)).status, 'dev');
  assert.equal((await stages(api, goldApp.request.id)).design.done_at, '');
  assert.equal((await app(api, bare.app.id)).status, 'dev');
  // в журнале — закрытие этапов
  const designId = (await api.pg.query("select id from tasks where parent_id = $1 and step = 'design'", [sora.request.id])).rows[0].id;
  assert.ok((await api.pg.query("select 1 from activity where task_id = $1 and field = 'status'", [designId])).rows.length);

  // повторный прогон — ничего нового; таблица «отстала» — назад не откатываем, сообщаем
  assert.equal((await sync(api, rows, false)).changes.length, 0);
  const back = await sync(api, [{ name: 'Google Lens v2', status: '', development: '[UX/UI] - In Progress' }], false);
  assert.ok(back.aheadInTm.some(x => x.app === 'Google Lens v2'));
  assert.ok((await stages(api, lens.request.id)).design.done_at, 'закрытый этап не открыли');

  // в сторе — все этапы и запрос закрыты
  await sync(api, [{ name: 'Sora v4', status: 'AppStore', development: 'Done' }], false);
  assert.equal((await app(api, sora.a.id)).status, 'live');
  assert.ok((await api.pg.query('select done_at from tasks where id = $1', [sora.request.id])).rows[0].done_at);

  // пустой Status в таблице статус в ТМ не сбрасывает
  await sync(api, [{ name: 'Sora v4', status: '', development: '' }], false);
  assert.equal((await app(api, sora.a.id)).status, 'live');

  // людям (даже CEO) функция закрыта — только Edge Function с ключом сервиса
  await api.as(ceo, () => assert.rejects(() => sync(api, rows, true), /permission denied/));
});
