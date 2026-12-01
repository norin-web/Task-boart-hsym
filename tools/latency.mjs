/**
 * Замер «кругов до сервера» по методам API: локальная база (PGlite) с задержкой на каждый запрос, как дорога до Supabase,
 * и пакетная отправка чтений, как в браузере (batchClient). Время метода / задержка ≈ сколько раз он ждёт сервер подряд.
 * Запуск: node tools/latency.mjs [задержка_мс=100]
 */
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createBackend } from '../web/src/backend.js';
import { pgliteClient, AUTH_STUB_SQL, actAs } from '../web/src/pglite-client.js';
import { batchClient } from '../web/src/batch.js';

const LAT = Number(process.argv[2]) || 100;
const SCHEMA = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const UID = n => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

const pg = new PGlite();
await pg.exec(AUTH_STUB_SQL);
await pg.exec(SCHEMA);
let delay = 0, hits = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// задержка — на каждом запросе клиента (actAs ходит в pg напрямую, мимо неё)
const slow = { query: async (...a) => { if (delay) { hits++; await sleep(delay); } return pg.query(...a); }, exec: (...a) => pg.exec(...a) };
const backend = createBackend(batchClient(pgliteClient(slow)), { lazyLog: true });
const api = async (m, p) => { const r = await backend.call(m, p || {}); if (!r.ok) throw new Error(`${m}: ${r.error}`); return r.data; };
const as = async (who, fn) => { await actAs(pg, who ? who.uid : null, who ? who.email : ''); try { return await fn(); } finally { await actAs(pg, null); } };

// данные: CEO, PM, дизайнер, iOS; юнит; 6 приложений на разных этапах; обычные задачи
let n = 0;
const mk = async (name, access, positionId) => {
  const p = await api('createPerson', { name, email: `u${++n}@x.ru`, access, positionId });
  await pg.query('update people set user_id = $1 where id = $2', [UID(n), p.id]);
  return { ...p, uid: UID(n), email: `u${n}@x.ru` };
};
const ceo = await mk('CEO', 'superadmin', '');
const pm = await mk('PM', 'moderator', '');
const des = await mk('Дизайнер', 'member', 'd_design');
const ios = await mk('iOS', 'member', 'd_ios');
const unit = await as(ceo, () => api('createUnit', { name: 'Gold' }));
for (const p of [pm, des, ios]) await as(ceo, () => api('setMember', { unitId: unit.id, personId: p.id }));
const apps = [];
for (let i = 0; i < 6; i++) apps.push((await as(ceo, () => api('createApp', { name: 'App ' + i, unitId: unit.id, noRequest: true }))).app);
await as(ceo, () => api('placeApps', { designerId: des.id, items: apps.map((a, i) => ({ id: a.id, stage: ['design', 'dev', 'dev', 'release', 'design', 'dev'][i] })) }));
for (let i = 0; i < 20; i++) await as(ceo, () => api('createTask', { unitId: unit.id, title: 'Задача ' + i, assigneeId: i % 2 ? des.id : ios.id }));
const board = await as(ceo, () => api('getBoard', { unitId: unit.id }));
const st = unitCols => unitCols;
const cols = board.unit.settings.columns;
const plain = board.tasks.find(t => !t.kind && t.assigneeId === ios.id);
const stage = board.tasks.find(t => t.kind === 'stage' && t.assigneeId === ios.id && !t.done);
const request = board.tasks.find(t => t.kind === 'request');
void st;

const today = '2026-12-01';
const cases = [
  ['CEO', 'bootstrap', { today }],
  ['CEO', 'getCeoDashboard', { today }],
  ['CEO', 'navCounts', { today }],
  ['CEO', 'getBoard', { unitId: unit.id, today }],
  ['CEO', 'getBoard (карточка)', { unitId: unit.id, only: stage.id }],
  ['CEO', 'getTaskTree', { id: request.id }],
  ['CEO', 'getTaskExtras', { id: stage.id }],
  ['CEO', 'listApps', {}],
  ['iOS', 'getMyBoard', { personId: ios.id, today }],
  ['iOS', 'heartbeat', { personId: ios.id }],
  ['iOS', 'updateTask статус', { id: plain.id, unitId: unit.id, patch: { status: cols.find(c => c.kind === 'progress').id } }],
  ['iOS', 'updateTask чеклист', { id: plain.id, patch: { checklist: [{ text: 'a', done: true }] } }],
  ['CEO', 'updateTask исполнитель', { id: plain.id, patch: { assigneeId: des.id } }],
  ['CEO', 'updateTask срок', { id: plain.id, patch: { dueDate: '2026-12-10' } }],
];
const who = { CEO: ceo, iOS: ios };
console.log(`задержка ${LAT} мс на запрос · время · кругов (запросов к базе)`);
for (const [w, label, payload] of cases) {
  const m = label.split(' ')[0];
  if (m === 'getTaskExtras' && !backend.methods?.getTaskExtras) { /* метод может называться иначе — пропустим при ошибке */ }
  delay = LAT; hits = 0;
  const t0 = performance.now();
  try { await as(who[w], () => api(m, payload)); } catch (e) { console.log(`${w.padEnd(4)} ${label.padEnd(26)} ошибка: ${e.message}`); delay = 0; continue; }
  const ms = performance.now() - t0;
  delay = 0;
  console.log(`${w.padEnd(4)} ${label.padEnd(26)} ${String(Math.round(ms)).padStart(5)} мс · ~${(ms / LAT).toFixed(1)} кругов (${hits} запросов)`);
}
