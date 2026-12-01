/**
 * «Задачи» юнита MVP, вид «Цикл» (решение владельца 2026-12-01: обзора нет, полный цикл — в «Задачах»): колонки — этапы жизненного цикла
 * (Бэклог → To do → Design → … → Release → Ревью Apple → В сторе), карточки — приложения в колонке своего текущего этапа.
 * Число — в шапке колонки. Клик по карточке — карточка запроса / приложения поверх страницы, со страницы ничего не уводит.
 */
import { S, personById, todayStr, appStatusById } from '../state.js';
import { h, fill, avatar, emptyBlock, skeleton, icon } from '../ui.js';
import { call } from '../api.js';
import { DEPT_EN } from '../naming.js';
import { peekTask } from './task.js';
import { openAppCard, appIcon, prioTag } from './apps.js';

// этапы флоу по порядку (параллельные — в порядке, в котором их видно в запросе)
const STEPS = ['design', 'art', 'ios', 'qa', 'integr', 'meta', 'store', 'retext', 'l10n', 'account', 'release'];
const STEP_NAME = k => DEPT_EN[k] || k;
const PAGE = 50; // колонка прокручивается сама; больше 50 — «Показать все · N»

/** Где приложение сейчас: колонка и детали карточки. Одна карточка на каждый открытый запрос; без запросов — по статусу приложения. */
function placeApps(apps) {
  const out = [];
  for (const a of apps) {
    const open = (a.requests || []).filter(r => !r.done);
    for (const r of open) {
      const cur = (r.stages || []).filter(s => !s.done && !s.blocked && STEPS.includes(s.step))
        .sort((x, y) => STEPS.indexOf(x.step) - STEPS.indexOf(y.step));
      const main = cur[0] || null;
      // отправлено в Apple: открыт только релиз, и он на ревью
      const atApple = a.review && (r.stages || []).length > 0 && (r.stages || []).every(s => s.done || s.step === 'release');
      const col = atApple ? 'apple' : main ? main.step : 'todo';
      const type = (String(r.title).match(/\[([^\]]+)\]/) || [])[1] || (r.type === 'new_app' ? 'New App' : 'Update');
      out.push({ col, app: a, request: r, stage: main, also: cur.slice(1).map(s => STEP_NAME(s.step)), type });
    }
    if (!open.length) {
      const live = (appStatusById(a.status) || {}).kind === 'live';
      out.push({ col: live ? 'live' : 'idle', app: a }); // 'live', не 'store': store — ключ этапа «Metadata»
    }
  }
  return out;
}

// данные вида: приложения юнита с этапами и идеи бэклога; на смену фильтра не перезапрашиваем (свежие 15 с)
let cache = { unit: '', at: 0, data: null };

/** Вид «Цикл» в «Задачах»: el — контейнер доски (#tasks). Фильтры «Задач» (позиции, люди, поиск, приложение) — те же. */
export async function renderCycle(el) {
  const u = S.board.unit;
  const draw = () => { if (S.route.mode === 'cycle' && el.isConnected && cache.unit === u.id) renderCycleBoard(el, cache.data); };
  S.cycleReload = () => { cache.at = 0; renderCycle(el); };
  if (cache.unit === u.id && cache.data) draw(); else fill(el, h('div', { class: 'cy-loading' }, skeleton()));
  if (cache.unit === u.id && Date.now() - cache.at < 15000) return;
  try {
    const [apps, ideas] = await Promise.all([call('listApps', { unitId: u.id }), call('listIdeas', {}).catch(() => [])]);
    cache = { unit: u.id, at: Date.now(), data: { apps, ideas: ideas.filter(i => i.unitId === u.id) } };
    draw();
  } catch (e) { console.warn('cycle:', e && e.message); }
}

/** Фильтры «Задач» для карточек цикла: позиция и исполнитель — по текущему этапу, поиск и приложение — по приложению. */
function passes(x) {
  const f = S.filters || {};
  const q = String(f.q || '').trim().toLowerCase();
  if (x.idea) return !q || x.idea.title.toLowerCase().includes(q) ? !(f.depts || []).length && !(f.assignees || []).length && !f.app : false;
  if (f.app && x.app.id !== f.app) return false;
  if (q && !(x.app.name + ' ' + (x.type || '')).toLowerCase().includes(q)) return false;
  const st = x.stage;
  if ((f.depts || []).length && !(st && f.depts.includes(st.departmentId))) return false;
  if ((f.assignees || []).length && !(st && f.assignees.includes(st.assigneeId || ''))) return false;
  return true;
}

export function renderCycleBoard(box, data) {
  const { apps, ideas } = data;
  const placed = placeApps(apps).filter(passes);
  const backlog = ideas.filter(i => !i.requestId && i.status !== 'taken').filter(i => passes({ idea: i }));
  const cols = [
    { id: 'backlog', name: 'Backlog', items: backlog.map(i => ({ idea: i })), hideEmpty: !!((S.filters || {}).depts || []).length },
    { id: 'todo', name: 'To do' },
    ...STEPS.map(k => ({ id: k, name: STEP_NAME(k) })),
    { id: 'apple', name: 'Ревью Apple' },
    { id: 'live', name: 'В сторе' },
    { id: 'idle', name: 'Без работы', hideEmpty: true },
  ].map(c => ({ ...c, items: c.items || placed.filter(x => x.col === c.id) }))
    .filter(c => !(c.hideEmpty && !c.items.length));
  const today = todayStr();
  const open = new Set();

  // карточка как в обычной доске: название, метки, ключ · срок · исполнитель, снизу — этапы запроса «готово / всего»
  const card = x => {
    if (x.idea) {
      return h('div', { class: 'card cy-card cy-idea', title: x.idea.description || x.idea.title },
        h('div', { class: 'cy-title' }, x.idea.title),
        h('div', { class: 'cy-tags' }, h('span', { class: 'cy-tag' }, x.idea.kind === 'update' ? 'Идея апдейта' : 'Идея')));
    }
    const { app, request, stage } = x;
    const who = stage ? personById(stage.assigneeId) : request ? personById(request.assigneeId) : null;
    const due = stage ? stage.dueDate : request ? request.dueDate : '';
    const late = !!due && due < today;
    const stages = request ? (request.stages || []).filter(s => STEPS.includes(s.step)) : [];
    const doneN = stages.filter(s => s.done).length;
    const typeShort = request ? (request.type === 'new_app' ? 'New App' : (x.type.match(/^Update #\d+/) || [x.type])[0]) : '';
    return h('div', {
      class: 'card cy-card', role: 'button', tabindex: '0',
      onclick: () => (request ? peekTask(request.unitId, stage ? stage.id : request.id) : openAppCard(app, () => S.cycleReload && S.cycleReload())),
      onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); },
    },
    h('div', { class: 'cy-head' }, appIcon(app, 'xs'), h('span', { class: 'cy-title', title: app.name + (x.type ? ' · ' + x.type : '') }, app.name)),
    request && h('div', { class: 'cy-tags' },
      h('span', { class: 'cy-tag' + (request.type === 'new_app' ? ' new' : ' upd'), title: x.type }, typeShort),
      x.also.map(n => h('span', { class: 'cy-tag', title: 'Параллельно идёт этот этап' }, n))),
    h('div', { class: 'cy-row' },
      request ? h('span', { class: 'cy-key' }, icon('checklist', 14), request.key || '') : h('span', { class: 'cy-key muted' }, (appStatusById(app.status) || {}).name || ''),
      h('span', { class: 'spacer' }),
      request && request.priority && prioTag(request.priority),
      due && h('span', { class: 'cy-due' + (late ? ' late' : ''), title: late ? 'Просрочено' : 'Срок' }, due.split('-').reverse().slice(0, 2).join('.')),
      who ? avatar(who, 'sm') : h('span', { class: 'avatar empty sm' })),
    stages.length > 0 && h('div', { class: 'cy-sub' }, icon('tree', 14), h('span', null, 'Этапы'), h('span', { class: 'cy-sub-n' }, `${doneN}/${stages.length}`),
      h('span', { class: 'cy-sub-bar' }, h('span', { style: { width: Math.round(doneN / stages.length * 100) + '%' } }))));
  };

  const column = c => {
    const list = h('div', { class: 'col-list' });
    const paint = () => fill(list,
      (open.has(c.id) ? c.items : c.items.slice(0, PAGE)).map(card),
      !c.items.length && h('div', { class: 'col-empty' }, 'Пусто'),
      c.items.length > PAGE && !open.has(c.id) && h('button', { class: 'btn ghost sm cy-more', onclick: () => { open.add(c.id); paint(); } }, 'Показать все · ' + c.items.length));
    paint();
    return h('div', { class: 'col cy-col' + (c.items.length ? '' : ' empty') },
      h('div', { class: 'col-head' }, h('span', { class: 'col-name' }, c.name), h('span', { class: 'col-count' }, c.items.length)),
      list);
  };
  const left = box.scrollLeft; // обновление в фоне (после правки в карточке) не сбрасывает прокрутку вбок
  fill(box, cols.length ? cols.map(column) : emptyBlock('Приложений пока нет', { ic: 'app' }));
  box.scrollLeft = left;
}

export const cycleSkeleton = () => skeleton();
