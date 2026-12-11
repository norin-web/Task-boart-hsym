import Sortable from 'sortablejs';
import { S, ASO_TRACKS, asoView, setAsoView, inAsoView, myDirection, taskById, appById, personById, activeFields, missingFor, missingNext, priorityOf, byPriority, safeUrl, colName, colById, colColor, columns, taskKey, isEmpty, optById, maxOrder, between, todayStr, isOverdue, taskDone, dueInfo, fmtValue, unitById, emptyCounts, freshFilters, saveBoardView, activeDepts, deptById, teamById, KIND_LABELS, KIND_COLORS, KIND_ICONS, PALETTE, isStaff, canEditTask, TASK_KINDS, me, ownTeamsOnly, visibleLinkFields, KINDS, LS, isSuper, isReworkColumn, setPeople, plural } from '../state.js';
import { $, h, icon, avatar, menu, closeMenu, modal, field, confirmDlg, promptDlg, toast, showErr, statusDot, statusIcon, fill, prioMark, isModalOpen, isMenuOpen } from '../ui.js';
import { call, send } from '../api.js';
import { navigate, link } from '../router.js';
import { updateSidebarCounts, renderUnread } from './sidebar.js';

import { viewSwitch } from './timeline.js';
import { openTask, closePanel, openCreateTask, duplicateTask, deleteTaskUndoable, refreshPanel } from './task.js';
import { unitHeader } from './unitnav.js';
import { stageName, isRejectTitle, parseTitle } from '../naming.js';

let sortables = [];
let quickInput = null;
const NO_DEPT = '__none';

/**
 * Доска юнита. Архив — только с фильтром «Архив» (его копится много); taskId — открытая задача: подгрузится, даже если в архиве.
 */
export async function loadBoard(unitId, taskId = S.panelTaskId, { only = false, lite = false } = {}) {
  // только карточка поверх страницы: одна задача без доски (partial) — экран доски юнита потом догрузит всё;
  // lite — вкладки юнита без доски (обзор, приложения, команда, настройки): без задач, только цифры по ним
  if ((only && taskId) || lite) {
    const d = await call('getBoard', only && taskId ? { unitId, only: taskId } : { unitId, lite: true, today: todayStr() });
    S.board = d;
    setPeople(d.people);
    S.departments = d.departments;
    if (d.teams) S.teams = d.teams;
    return;
  }
  const archived = !!(S.filters && S.filters.archived) || !!(S.board && S.board.unit.id === unitId && S.board.withArchived);
  const doneLimit = (S.boardDoneLimit && S.boardDoneLimit[unitId]) || undefined;
  // foldDone: выполненные этапы открытых запросов свёрнуты в карточку запроса — экрану доски их не грузим
  const foldDone = foldStages();
  const d = await call('getBoard', { unitId, archived, taskId: taskId || undefined, doneLimit, foldDone });
  S.board = d;
  d.foldDone = foldDone; // доске команды (этапы отдельно) нужны и выполненные этапы — при переходе догружаем
  setPeople(d.people);
  S.departments = d.departments;
  if (d.teams) S.teams = d.teams;
  S.quick = { status: null, dept: null, text: '' };
  const u = unitById(unitId);
  if (u) Object.assign(u, d.unit, { members: d.members.map(m => m.personId) });
}

/* ================= Каркас экрана ================= */

export function renderBoardView() {
  const mode = S.route.mode;
  if (mode === 'list' || mode === 'board' || mode === 'cycle') LS.set('tasksMode', mode);  // вкладка «Задачи» откроет этот вид
  const team = teamById(S.route.team);
  fill($('#main'),
    ...unitHeader(team ? '' : mode === 'list' ? 'list' : mode === 'cycle' ? 'cycle' : 'board', [
      // поиск — в шапке, рядом с колокольчиком и «Задачей»: строка под шапкой — только вид и фильтры
      boardSearch(),
      !team && teamStack(),
      isStaff() && h('button', {
        class: 'btn primary', title: 'Новая задача (C)', 'aria-haspopup': isSuper() ? 'menu' : null,
        // CEO выбирает: задача, новое приложение или апдейт приложения (их заводит только CEO); остальным — сразу задача
        onclick: e => {
          if (!isSuper()) return openCreateTask();
          e.stopPropagation();
          menu(e.currentTarget, [
            { label: 'Задача', icon: 'plus', action: () => openCreateTask() },
            { label: 'Новое приложение', icon: 'app', action: () => import('./apps.js').then(m => m.openCreateApp(() => reloadBoard().catch(() => {}), S.board.unit.id)) },
            { label: 'Апдейт приложения', icon: 'refresh', action: () => import('./apps.js').then(m => m.openUpdateRequest(() => reloadBoard().catch(() => {}), S.board.unit.id)) },
          ]);
        },
      }, icon('plus', 16), h('span', { class: 'btn-label' }, 'Добавить')),
      // доска команды: свои колонки (видимость и порядок) — CEO и PM
      team && isStaff() && h('button', { class: 'icon-btn', title: 'Настройки доски команды', 'aria-label': 'Настройки доски команды', onclick: () => teamBoardDialog(team) }, icon('sliders', 17)),
    ], team),
    // вид (доска / список), у ASO — «Мета / Тексты», и фильтры — одной строкой
    filterBar([!team && viewSwitch(mode === 'list' ? 'list' : mode === 'cycle' ? 'cycle' : 'board'), !isProductTeam(team) && typeSwitch(), asoBoard(team) && asoSwitch(() => { renderBoardView(); }),
      isProductTeam(team) && productSwitch(() => { renderBoardView(); })]),
    h('div', { id: 'tasks', class: mode === 'list' ? 'view-body' : mode === 'cycle' ? 'board cy-board' : 'board' }));
  renderTasks();
}

/** Команда ASO: её позиции — ASO Specialist. */
/** Product Team: позиция Product owner (или стандартная команда t_product). */
export const isProductTeam = team => !!team && (team.id === 't_product' || (team.departmentIds || []).includes('d_po'));
/** Что за продуктовая карточка: новое приложение (New App), апдейт или реджект (задача «Реджект №N»); иначе — не сюда. */
const productKind = t => (t.kind !== 'request' ? '' : t.requestType === 'new_app' ? 'new' : t.requestType === 'update' ? 'update' : isRejectTitle(t.title) ? 'reject' : '');
const productView = () => { const v = LS.get('productView', 'all'); return ['all', 'new', 'update', 'reject'].includes(v) ? v : 'all'; };
function productSwitch(onChange) {
  const pool = S.board.tasks.filter(t => !t.archived && productKind(t));
  const n = k => pool.filter(t => !taskDone(t) && (k === 'all' || productKind(t) === k)).length;
  return h('div', { class: 'seg aso-seg', role: 'radiogroup', 'aria-label': 'Новые приложения, апдейты или реджекты' },
    [['all', 'Все', 'layers'], ['new', 'Новые', 'app'], ['update', 'Апдейты', 'refresh'], ['reject', 'Реджекты', 'rejected']].map(([v, label, ic]) =>
      h('button', { class: productView() === v ? 'on' : '', role: 'radio', 'aria-checked': String(productView() === v),
        onclick: () => { if (productView() === v) return; LS.set('productView', v); onChange(); } }, icon(ic, 14), label, h('span', { class: 'my-type-n' }, n(v)))));
}

export const isAsoTeam = team => !!team && ((team.departmentIds || []).includes('d_aso') || team.id === 't_aso');

/** «Мета / Тексты» на доске: доска команды ASO, а на доске юнита — у того, кто ведёт меты (ASO-специалист, CEO «Меты»). */
const asoBoard = team => isAsoTeam(team) || (!team && myDirection() === 'meta');

/** Переключатель ASO «Мета / Тексты»: крупный, сразу видно, в какой сущности работаешь. */
export function asoSwitch(onChange) {
  return h('div', { class: 'seg aso-seg', role: 'radiogroup', 'aria-label': 'Мета или тексты' }, ASO_TRACKS.map(([v, label]) =>
    h('button', { class: asoView() === v ? 'on' : '', role: 'radio', 'aria-checked': String(asoView() === v),
      onclick: () => { if (asoView() === v) return; setAsoView(v); onChange(); } }, icon(v === 'meta' ? 'meta' : 'edit', 14), label)));
}

/** Люди команды в этом юните. */
// в команде — кого в неё добавили, и люди её позиций (ASO-специалист — в команде ASO, даже если команду ему не отметили)
const teamPeople = team => S.board.members.map(m => personById(m.personId))
  .filter(p => p && ((p.teamIds || []).includes(team.id) || (team.departmentIds || []).some(d => (p.positionIds || [p.positionId]).includes(d)) || (team.id === 't_aso' && (p.positionIds || [p.positionId]).includes('d_aso'))))
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

/** Аватары команды в шапке — клик ведёт на вкладку «Команда». */
function teamStack() {
  const list = S.board.members.map(m => personById(m.personId)).filter(Boolean);
  const attrs = { class: 'team-stack', title: 'Команда: ' + (list.map(p => p.name).join(', ') || 'пока никого') };
  return link({ unit: S.board.unit.id, mode: 'team' }, attrs,
    list.slice(0, 5).map(p => avatar(p, 'sm')),
    list.length > 5 && h('span', { class: 'avatar sm more' }, '+' + (list.length - 5)),
    !list.length && h('span', { class: 'hint' }, '+ команда'));
}

/** Перерисовать задачи (доска или список) без пересоздания шапки и фильтров. */
export function renderTasks() {
  const el = $('#tasks');
  if (!el || !S.board) return;
  saveBoardView(S.board.unit.id); // любое изменение фильтров/дорожек приходит сюда — запоминаем для этой доски
  if (S.route.mode === 'list') renderList(el);
  else if (S.lanes && isStaff() && (S.lanes !== 'kind' || S.board.tasks.some(t => t.kind === 'request')) && (S.lanes !== 'app' || S.board.tasks.some(t => t.appId))) renderLanes(el);
  else renderColumns(el);
  syncCounts();
  drawBulk();
}

/* ---------- массовое редактирование: Ctrl/⌘ + клик выделяет карточки, панель снизу меняет всем сразу ---------- */

const picked = new Set();
/** Выделить / снять карточку (Ctrl или ⌘ + клик). */
function togglePick(t, el) {
  if (picked.has(t.id)) picked.delete(t.id); else picked.add(t.id);
  if (el) el.classList.toggle('picked', picked.has(t.id));
  drawBulk();
}
export function clearPicked() {
  picked.clear();
  document.querySelectorAll('.card.picked').forEach(el => el.classList.remove('picked'));
  drawBulk();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && picked.size && !isModalOpen() && !isMenuOpen()) clearPicked(); });
// ушли с досок юнита — выделение снимаем (панель не висит на других экранах)
window.addEventListener('hashchange', () => { if (picked.size && !location.hash.startsWith('#/u/')) clearPicked(); });

/** Применить изменение ко всем выбранным: по одной задаче (права и правила — для каждой), итог — одним сообщением. */
async function bulkApply(patch, label) {
  const ids = [...picked].filter(id => taskById(id));
  let ok = 0;
  const fails = [];
  for (const id of ids) {
    try { await send('updateTask', { id, patch }); ok++; } catch (e) { fails.push(`${taskById(id).title}: ${e.message}`); }
  }
  clearPicked();
  await reloadBoard();
  if (!fails.length) toast(`${label}: изменено ${ok}`);
  else showErr(new Error(`${label}: изменено ${ok} из ${ids.length}. Не получилось — ${fails.slice(0, 3).join('; ')}${fails.length > 3 ? ` и ещё ${fails.length - 3}` : ''}`));
}

function drawBulk() {
  let bar = document.getElementById('bulk-bar');
  // выбранные, которых уже нет на доске (перешли в другой юнит, удалены), — снимаем
  for (const id of [...picked]) if (!S.board || !taskById(id)) picked.delete(id);
  if (!picked.size || !document.getElementById('tasks')) { if (bar) bar.remove(); return; }
  if (!bar) { bar = h('div', { id: 'bulk-bar', class: 'bulk-bar', role: 'toolbar', 'aria-label': 'Массовое редактирование' }); document.body.append(bar); }
  const posOf = p => (deptById(p.positionId) || {}).name;
  const people = () => S.board.members.map(m => personById(m.personId)).filter(p => p && p.active).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  fill(bar,
    h('b', null, `Выбрано ${picked.size}`),
    h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); menu(e.currentTarget, [{ title: 'Исполнитель для всех' },
      { label: 'Не назначен', icon: 'user', action: () => bulkApply({ assigneeId: '' }, 'Исполнитель') },
      ...people().map(p => ({ label: posOf(p) ? `${p.name} · ${posOf(p)}` : p.name, icon: 'user', action: () => bulkApply({ assigneeId: p.id }, 'Исполнитель') }))], { align: 'left' }); } },
    icon('user', 14), 'Исполнитель', icon('chevron', 12)),
    h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); menu(e.currentTarget, [{ title: 'Статус для всех' },
      ...columns().map(c => ({ label: c.name, icon: 'blank', action: () => bulkApply({ status: c.id }, 'Статус') }))], { align: 'left' }); } },
    icon('progress', 14), 'Статус', icon('chevron', 12)),
    h('button', { class: 'btn ghost sm', onclick: clearPicked, title: 'Esc' }, 'Снять выделение'),
    h('span', { class: 'muted bulk-hint' }, 'Ctrl / ⌘ + клик — добавить карточку'));
}

function syncCounts() {
  const c = emptyCounts();
  const today = todayStr();
  const key = { todo: 'todo', progress: 'in_progress', done: 'done' };
  S.board.tasks.forEach(t => {
    if (t.archived || t._temp) return;
    c[key[colById(t.status).kind]]++;
    if (isOverdue(t, today)) c.overdue++;
  });
  const u = unitById(S.board.unit.id);
  if (u) u.counts = c;
  updateSidebarCounts();
}

/* ================= Фильтры ================= */

/** Поиск по задачам доски — в шапке экрана («/» — фокус). */
function boardSearch() {
  return h('div', { class: 'search-inp head-search' },
    icon('search', 15),
    h('input', {
      id: 'board-search', class: 'inp', type: 'search', placeholder: 'Поиск по задачам', value: S.filters.q,
      oninput: e => { S.filters.q = e.target.value; renderTasks(); drawFilterRest(); },
      onkeydown: e => { if (e.key === 'Escape') { e.target.value = ''; S.filters.q = ''; e.target.blur(); renderTasks(); drawFilterRest(); } },
    }));
}

function filterBar(lead = []) {
  requestAnimationFrame(fitChips);
  return h('div', { class: 'filterbar' }, ...lead.filter(Boolean), h('div', { id: 'fb-rest', class: 'row' }, filterRest()));
}

function drawFilterRest() {
  const el = $('#fb-rest');
  if (el) { fill(el, filterRest()); fitChips(); }
}

/** Чипы позиций — одной лентой: не влезают — прокрутка (и колесом мыши) с затуханием у края. */
function fitChips() {
  const c = $('#fb-rest .dept-chips');
  if (!c) return;
  const upd = () => {
    c.classList.toggle('fade-r', c.scrollLeft + c.clientWidth < c.scrollWidth - 2);
    c.classList.toggle('fade-l', c.scrollLeft > 2);
  };
  c.onscroll = upd;
  c.onwheel = e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && c.scrollWidth > c.clientWidth) { c.scrollLeft += e.deltaY; e.preventDefault(); } };
  upd();
}
window.addEventListener('resize', () => fitChips());

const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v));

function filterRest() {
  const f = S.filters;
  const B = S.board.unit.settings.builtins;
  const set = (key, val) => { f[key] = val; renderTasks(); drawFilterRest(); };

  // Исполнители: команда + все, у кого есть задачи в юните
  // Lead и сотрудник — только люди своих команд и исполнители видимых им задач: чужие команды не раскрываем
  const mine = (me() || {}).teamIds || [];
  const unitPeople = S.board.members.map(m => m.personId)
    .filter(id => !ownTeamsOnly() || id === S.meId || ((personById(id) || {}).teamIds || []).some(t => mine.includes(t)));
  const ids = [...new Set(unitPeople.concat(S.board.tasks.filter(t => !t.archived && t.assigneeId).map(t => t.assigneeId)))];
  const people = ids.map(personById).filter(Boolean).slice(0, 10);
  const onTeam = !!S.route.team; // на доске команды людей выбирают карточками «кто чем занят»
  const hasDepts = !onTeam && isStaff() && !B.department.hidden && activeDepts().length > 0;
  const depts = hasDepts && h('div', { class: 'row dept-chips' },
    h('button', { class: 'fchip' + (f.depts.length ? '' : ' on'), onclick: () => set('depts', []) }, 'Все'),
    activeDepts().map(d => h('button', {
      class: 'fchip dept' + (f.depts.includes(d.id) ? ' on' : ''), style: { '--dc': d.color },
      onclick: () => set('depts', toggleIn(f.depts, d.id)),
    }, d.name)));

  const optFields = activeFields().filter(x => (x.type === 'select' || x.type === 'multiselect') && x.options.length);
  const optCount = f.opts.length;
  const active = !!(f.q || f.assignees.length || f.depts.length || f.overdue || f.open || f.archived || optCount || f.app);
  // приложения, по которым есть задачи на этой доске
  const apps = [...new Set(S.board.tasks.filter(t => t.appId && !t.archived).map(t => t.appId))].map(appById).filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
  const appNow = appById(f.app);

  const filterN = f.assignees.length + f.depts.length + (f.overdue ? 1 : 0) + (f.open ? 1 : 0) + (f.archived ? 1 : 0) + optCount + (f.app ? 1 : 0);
  const canLanes = S.route.mode === 'board' && isStaff();
  const laneOpts = canLanes && [
    [false, 'Без группировки', 'columns'],
    !B.department.hidden && [true, 'По позициям', 'rows'],
    S.board.tasks.some(t => t.kind === 'request') && ['kind', 'По типу', 'zap'],
    apps.length > 0 && ['app', 'По приложениям', 'rows'],
  ].filter(Boolean);
  const chk = (label, on, onchange, lead) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, onchange: e => onchange(e.target.checked) }), lead, label);
  const filtersMenu = anchor => {
    const items = [];
    const group = (title, nodes) => { if (!nodes.length) return; if (items.length) items.push({ sep: true }); items.push({ title }, ...nodes); };
    group('Исполнитель', !onTeam && !B.assignee.hidden ? [
      ...people.map(p => chk(p.name, f.assignees.includes(p.id), () => set('assignees', toggleIn(f.assignees, p.id)), avatar(p, 'sm'))),
      chk('Без исполнителя', f.assignees.includes(NO_DEPT), () => set('assignees', toggleIn(f.assignees, NO_DEPT))),
    ] : []);
    group('Позиция', hasDepts ? activeDepts().map(d => chk(d.name, f.depts.includes(d.id), () => set('depts', toggleIn(f.depts, d.id)),
      h('span', { class: 'dot', style: { background: d.color } }))) : []);
    group('Приложение', apps.length ? [
      { label: appNow ? appNow.name + ' · сменить' : 'Все приложения', icon: 'app', action: () => setTimeout(() => menu(anchor, [{ title: 'Приложение' },
        { label: 'Все приложения', icon: appNow ? null : 'check', action: () => set('app', '') },
        ...apps.map(a => ({ label: a.name, icon: f.app === a.id ? 'check' : 'app', action: () => set('app', a.id) }))]), 0) },
    ] : []);
    optFields.forEach(fld => group(fld.name, fld.options.map(o => chk(o.name, f.opts.includes(o.id),
      on => { f.opts = on ? f.opts.concat(o.id) : f.opts.filter(x => x !== o.id); renderTasks(); drawFilterRest(); },
      h('span', { class: 'dot', style: { background: o.color } })))));
    group('Показывать', [
      // этапы приложений — отдельными карточками (иначе приложение = одна карточка-запрос с прогрессом)
      !S.route.team && S.board.tasks.some(t => t.kind === 'request') && chk('Этапы приложений отдельно', !foldStages(), v => { LS.set('foldStages', !v); loadBoard(S.board.unit.id).catch(showErr).then(() => { renderTasks(); drawFilterRest(); }); }),
      !B.dueDate.hidden && chk('Только просроченные', !!f.overdue, v => set('overdue', v)),
      chk('Скрыть выполненные', !!f.open, v => set('open', v)),
      // архив грузится с сервера только по этому фильтру
      chk('Архив', !!f.archived, v => (v && !S.board.withArchived ? (f.archived = v, reloadBoard().then(drawFilterRest)) : set('archived', v))),
    ].filter(Boolean));
    menu(anchor, items, { cls: 'fb-menu' });
  };
  const lanesMenu = anchor => menu(anchor, [{ title: 'Группировка' }, ...laneOpts.map(([v, label, ic]) => ({
    label, icon: S.lanes === v || (!S.lanes && v === false) ? 'check' : 'blank',
    action: () => { S.lanes = v; renderTasks(); drawFilterRest(); },
  }))]);
  void depts; // ряд пинов позиций убран (макет B01) — позиции в «Фильтрах»
  return [
    h('span', { class: 'spacer' }),
    h('div', { class: 'row fb-tools' },
    h('button', { class: 'fchip' + (filterN ? ' on' : ''), onclick: e => { e.stopPropagation(); filtersMenu(e.currentTarget); } },
      icon('filter', 14), 'Фильтры', filterN > 0 && h('span', { class: 'n' }, filterN)),
    canLanes && laneOpts.length > 1 && h('button', { class: 'fchip' + (S.lanes ? ' on' : ''), title: 'Как разложить задачи на доске', onclick: e => { e.stopPropagation(); lanesMenu(e.currentTarget); } },
      icon('rows', 14), S.lanes ? (laneOpts.find(([v]) => v === S.lanes) || [])[1] || 'Группировка' : 'Группировка'),
    active && h('button', {
      class: 'link-btn fb-reset', onclick: () => {
        S.filters = freshFilters();
        const s = $('#board-search'); if (s) s.value = '';
        renderTasks(); drawFilterRest(); drawTypeSwitch();
      },
    }, 'Сбросить')),
  ];
}

/** Выполнена давно — дольше, чем юнит держит выполненные на доске. */
const staleDone = t => {
  const days = S.board.unit.settings.hideDoneDays;
  return !!days && !t.archived && taskDone(t) && !!t.doneAt && t.doneAt < new Date(Date.now() - days * 864e5).toISOString();
};
/** Давние выполненные прячем, пока их не показали; поиск и фильтр «Архив» видят всё. */
const hidingOld = () => !S.filters.archived && !S.filters.q.trim() && S.showOldDone !== S.board.unit.id;
/** Сколько давних выполненных скрыто в колонке (с учётом остальных фильтров). */
const hiddenOld = colId => (hidingOld() ? filterTasks({ withOld: true }).filter(t => staleDone(t) && colById(t.status).id === colId).length : 0);

/** «Ещё N выполненных — показать» / «Скрыть давние» под колонкой «Готово». */
function oldDoneToggle(col) {
  if (col.kind !== 'done' || !S.board.unit.settings.hideDoneDays) return null;
  const shown = S.showOldDone === S.board.unit.id;
  const n = hiddenOld(col.id);
  if (!shown && !n) return null;
  if (shown && !S.board.tasks.some(t => staleDone(t) && colById(t.status).id === col.id)) return null;
  return h('button', { class: 'old-done', onclick: () => { S.showOldDone = shown ? '' : S.board.unit.id; renderTasks(); } },
    icon(shown ? 'eyeOff' : 'eye', 13), shown ? 'Скрыть давние' : `Показать давние выполненные · ${n}`);
}

/**
 * «Приложение = одна карточка» (по умолчанию): этапы и их подзадачи прячутся, если на доске виден их запрос —
 * его карточка с прогрессом «N из M» открывает список этапов. Кто запросов не видит (лид, сотрудник), видит этапы как раньше.
 * Выключается в «Фильтрах» → «Этапы приложений отдельно» (запоминается в браузере).
 */
// на доске команды — всегда отдельно: запрос (позиция PM) на неё не попадает, и свёрнутые в него этапы пропали бы
export const foldStages = () => !S.route.team && LS.get('foldStages', true) !== false;
function foldedChild(t, byId) {
  let p = t.parentId && byId.get(t.parentId);
  for (let i = 0; p && i < 3; i++) {
    if (p.kind === 'request') return true;
    p = p.parentId && byId.get(p.parentId);
  }
  return false;
}

export function filterTasks(opts = {}) {
  const f = S.filters;
  const byId = foldStages() ? new Map(S.board.tasks.map(t => [t.id, t])) : null;
  const q = f.q.trim().toLowerCase();
  const today = todayStr();
  const groups = {}; // fieldId → выбранные варианты
  for (const id of f.opts) {
    const fld = activeFields().find(x => (x.options || []).some(o => o.id === id));
    if (fld) (groups[fld.id] = groups[fld.id] || []).push(id);
  }
  const team = teamById(S.route.team);
  const inTeam = team && new Set(teamPeople(team).map(p => p.id));
  // у команды заданы позиции — только задачи этих позиций (задача без позиции — по человеку);
  // задача её позиции без исполнителя тоже здесь — видно, что ждёт людей; CEO видит все задачи позиции команды, чьи бы ни были
  const ceo = isSuper();
  const teamDepts = team && (team.departmentIds || []).length ? new Set(team.departmentIds) : null;
  const qaTeam = !!(teamDepts && teamDepts.has('d_qa'));
  const asoTeam = asoBoard(team);
  const product = isProductTeam(team);
  return S.board.tasks.filter(t => {
    // этап «в плане» на доске не стоит — сюда он попадает, только когда открыт по ссылке из запроса
    if (t.num === 0) return false;
    // «Все задачи · New Apps · Update» (макет B01)
    // на доске Product Team переключателя нет (там свой «Все / Новые / Апдейты / Реджекты») — фильтр типа не действует
    if (f.ptype && !product && reqTypeOf(t) !== f.ptype) return false;
    // Product Team — продуктовая работа: запросы New App, апдейты и реджекты юнита (не этапы); переключатель «Все / Новые / Апдейты / Реджекты»
    if (product) {
      // запрос на бэкенд от разработчика — тоже работа PM: в Product Team (во «Все»)
      const k = productKind(t) || (t.step === 'backend' ? 'backend' : '');
      if (!k || (productView() !== 'all' && productView() !== k)) return false;
      if (t.archived && !f.archived) return false;
      if (!opts.withOld && hidingOld() && staleDone(t)) return false;
      if (f.assignees.length && !f.assignees.includes(t.assigneeId || NO_DEPT)) return false;
      if (f.app && t.appId !== f.app) return false;
      if (f.overdue && !isOverdue(t, today)) return false;
      return true;
    }
    // запрос (New App, апдейт, реджект) — работа PM: на досках команд его нет, только в Product Team и на доске юнита;
    // позицию запрос получает от исполнителя (PM-дизайнер → «UX/UI Designer»), из-за этого он попадал к дизайнерам
    if (team && t.kind === 'request') return false;
    // запрос на бэкенд (подзадача этапа iOS, исполнитель — кто ведёт запрос) — тоже работа PM, не доски команды
    if (team && t.step === 'backend') return false;
    // ASO: вкладка «Мета» или «Тексты»
    // на доске команды ASO — строго одна вкладка (неопознанное — «Мета»); на доске юнита у CEO «Меты» — чужие отделы в обеих
    if (asoTeam && !inAsoView(t, !!team)) return false;
    if (byId && (t.kind === 'stage' || t.step === 'part') && foldedChild(t, byId)) return false;
    // у QA на доске — и задачи разработчиков, которые тестировщики вернули в «Доработку»
    const qaBack = qaTeam && isReworkColumn(colById(t.status));
    if (!qaBack && inTeam && !inTeam.has(t.assigneeId) && !((ceo || !t.assigneeId) && teamDepts && teamDepts.has(t.departmentId))) return false;
    // доска команды — по отделу задачи: задача без отдела сюда не попадает (только через исполнителя было бы не по отделу)
    if (!qaBack && teamDepts && !teamDepts.has(t.departmentId)) return false;
    if (t.archived && !f.archived) return false;
    if (!opts.withOld && hidingOld() && staleDone(t)) return false;
    // у запроса на карточке — люди этапов в работе: фильтр «Исполнитель» находит его и по ним
    if (f.assignees.length && !f.assignees.includes(t.assigneeId || NO_DEPT) && !(t.kind === 'request' && stageAssignees(t).some(id => f.assignees.includes(id)))) return false;
    if (f.depts.length && !f.depts.includes(t.departmentId)) return false;
    if (f.overdue && !isOverdue(t, today)) return false;
    if (f.open && taskDone(t)) return false;
    if (f.app && t.appId !== f.app) return false;
    for (const fid in groups) {
      const v = t.fields[fid];
      const vals = Array.isArray(v) ? v : v ? [v] : [];
      if (!groups[fid].some(id => vals.includes(id))) return false;
    }
    if (q && !(t.title + ' ' + t.description + ' ' + taskKey(t)).toLowerCase().includes(q)) return false;
    return true;
  });
}

/* ================= Доска ================= */

function beginRender() {
  // Фокус возвращаем в быстрое создание, только если он был на доске (не отбираем у поиска)
  const a = document.activeElement;
  const keepFocus = !a || a === document.body || !!a.closest('#tasks');
  quickInput = null;
  sortables.forEach(s => s.destroy());
  sortables = [];
  return () => {
    if (quickInput && keepFocus && !S.panelTaskId && !$('#modal-root').children.length) {
      quickInput.focus();
      quickInput.setSelectionRange(quickInput.value.length, quickInput.value.length);
    }
  };
}

function makeList(items, status, dept, emptyText) {
  const list = h('div', { class: 'col-list', dataset: { status, dept: dept == null ? '' : dept, lane: dept == null ? '' : '1' } },
    items.map(t => taskCard(t, dept != null)),
    !items.length && emptyText && h('div', { class: 'col-empty' }, emptyText));
  sortables.push(Sortable.create(list, {
    group: 'tasks', animation: 150, delay: 120, delayOnTouchOnly: true,
    draggable: '.card:not(.temp):not(.locked)', ghostClass: 'sortable-ghost', fallbackClass: 'sortable-drag', forceFallback: true, fallbackTolerance: 4,
    onEnd: onDragEnd,
  }));
  return list;
}

/** Значок колонки: ревью — отдельная форма, остальное — по типу колонки. */
const colIconKind = col => (col.id === 'review' || /^(review|ревью|в ревью)$/i.test(col.name) ? 'review' : col.kind);

function colHead(col, count) {
  return h('div', { class: 'col-head' },
    statusIcon(colIconKind(col), 16),
    h('span', { class: 'col-name', title: KIND_LABELS[col.kind] }, col.name),
    h('span', { class: 'col-count' }, count),
    h('span', { class: 'spacer' }),
    isStaff() && h('button', { class: 'icon-btn sm', title: 'Добавить задачу', onclick: () => openQuickAdd(col.id, null) }, icon('plus', 15)),
    isStaff() && h('button', { class: 'icon-btn sm col-menu-btn', title: 'Настроить колонку', onclick: e => { e.stopPropagation(); columnMenu(e.currentTarget, col); } }, icon('more', 15)));
}

/** Сколько карточек показывать в колонке (по 40, «Показать ещё» добавляет): ключ — юнит и колонка. */
const COL_PAGE = 40;
const colShown = {};
const shownKey = colId => S.board.unit.id + ':' + colId;

/**
 * «Показать ещё» под колонкой: сначала докрываем загруженные карточки; в «Готово» — когда показаны все загруженные,
 * а в базе их больше, догружаем следующую порцию выполненных.
 */
/** Сколько выполненных (не свёрнутых в открытый запрос) загружено на доску — сравниваем с doneTotal из базы. */
const loadedDone = () => {
  const open = new Set(S.board.tasks.filter(t => !t.archived && colById(t.status).kind !== 'done').map(t => t.id));
  return S.board.tasks.filter(t => !t.archived && colById(t.status).kind === 'done' && !open.has(t.parentId)).length;
};
function moreButton(col, total, shown) {
  // выполненные грузятся от новых к старым: если давние уже спрятаны («Ещё N выполненных — показать»), дальше грузить нечего
  const serverMore = col.kind === 'done' && S.board.doneTotal != null && S.board.doneTotal > loadedDone()
    && !(hidingOld() && S.board.tasks.some(staleDone));
  if (shown >= total && !serverMore) return null;
  const left = shown < total ? total - shown : S.board.doneTotal - loadedDone();
  return h('button', { class: 'col-more', type: 'button', onclick: async e => {
    if (shown < total) { colShown[shownKey(col.id)] = shown + COL_PAGE; renderTasks(); return; }
    e.currentTarget.disabled = true;
    const unitId = S.board.unit.id;
    S.boardDoneLimit = { ...(S.boardDoneLimit || {}), [unitId]: (S.board.doneLimit || 150) + 150 };
    colShown[shownKey(col.id)] = shown + COL_PAGE;
    try { await loadBoard(unitId); } catch (err) { showErr(err); }
    renderTasks();
  } }, shown < total || !narrowed() ? `Показать ещё · ${left}` : 'Загрузить ещё выполненные');
}
/** Доска команды или фильтр: число выполненных в базе — по всему юниту, здесь его не показываем. */
const narrowed = () => {
  const f = S.filters;
  return !!(S.route.team || f.q || f.assignees.length || f.depts.length || f.opts.length || f.app || f.overdue || f.ptype);
};

/**
 * Колонки доски. На доске команды колонки, которые её позиции не используют, скрыты: «Доработка» (возврат с тестирования
 * разработчику) — у команд iOS и QA (QA видит, что вернул). Если в колонке всё же есть видимые задачи — она остаётся.
 */
const REWORK_POSITIONS = ['d_ios', 'd_qa'];
function boardColumns(tasks) {
  const team = teamById(S.route.team);
  // своя настройка доски команды (порядок и скрытые колонки) — главнее правила про «Доработку»
  const tb = team && (S.board.unit.settings.teamBoards || {})[team.id];
  if (tb) return teamColumns(tb);
  const deps = (team && team.departmentIds) || [];
  if (!deps.length || deps.some(d => REWORK_POSITIONS.includes(d))) return columns();
  return columns().filter(c => !isReworkColumn(c) || tasks.some(t => colById(t.status) === c));
}

/** Колонки юнита в порядке доски команды (новые колонки юнита — в конце), без скрытых. */
function teamColumns(tb) {
  const cols = columns();
  const pos = c => { const i = tb.order.indexOf(c.id); return i < 0 ? 1000 + cols.indexOf(c) : i; };
  return [...cols].sort((a, b) => pos(a) - pos(b)).filter(c => !tb.hidden.includes(c.id));
}

/**
 * «Настройки доски» команды (CEO и PM): какие колонки юнита видны на её доске и в каком порядке — перетаскиванием за grip.
 * Хранится в настройках юнита (settings.teamBoards[teamId]); «Как в юните» — убрать свою настройку.
 */
export function teamBoardDialog(team) {
  const u = S.board.unit;
  const cur = (u.settings.teamBoards || {})[team.id];
  let order = (cur ? teamColumns({ ...cur, hidden: [] }) : columns()).map(c => c.id);
  const hidden = new Set(cur ? cur.hidden : []);
  const tasks = filterTasks();
  const count = id => tasks.filter(t => colById(t.status).id === id).length;
  const list = h('div', { class: 'tbd-list' });
  const draw = () => fill(list, order.map(id => {
    const c = colById(id);
    const on = !hidden.has(id);
    const n = count(id);
    return h('label', { class: 'tbd-row' + (on ? '' : ' off'), dataset: { id } },
      h('span', { class: 'tbd-grip', title: 'Перетащите, чтобы изменить порядок' }, icon('grip', 16)),
      h('input', { type: 'checkbox', checked: on, 'aria-label': 'Показывать «' + c.name + '»', onchange: e => { if (e.target.checked) hidden.delete(id); else hidden.add(id); draw(); } }),
      h('span', { class: 'tbd-dot', style: { background: colColor(c) } }),
      h('span', { class: 'tbd-name' }, c.name),
      h('span', { class: 'muted tbd-n' }, n ? `${n} ${plural(n, ['задача', 'задачи', 'задач'])}` : ''));
  }));
  draw();
  Sortable.create(list, { handle: '.tbd-grip', forceFallback: true, animation: 120,
    onEnd: () => { order = [...list.querySelectorAll('.tbd-row')].map(r => r.dataset.id); } });
  const save = async next => {
    const teamBoards = { ...(u.settings.teamBoards || {}) };
    if (next) teamBoards[team.id] = next; else delete teamBoards[team.id];
    const saved = await send('updateUnit', { id: u.id, settings: { ...u.settings, teamBoards } });
    Object.assign(u, saved);
    const lu = unitById(u.id);
    if (lu) Object.assign(lu, { settings: saved.settings });
    renderTasks();
  };
  modal({
    title: 'Настройки доски · ' + team.name,
    cls: 'dlg tbd-dlg',
    body: [h('p', { class: 'hint', style: { marginTop: 0 } }, 'Какие колонки юнита видны на доске этой команды и в каком порядке. Колонки и задачи юнита не меняются — только вид этой доски.'), list],
    footLeft: cur && h('button', { class: 'btn ghost', title: 'Убрать свою настройку: колонки как на доске юнита',
      onclick: async e => { e.currentTarget.disabled = true; try { await save(null); document.querySelector('.tbd-dlg .modal-head .icon-btn').click(); toast('Доска команды — как в юните'); } catch (err) { showErr(err); } } }, icon('refresh', 14), 'Как в юните'),
    actions: [
      { label: 'Отмена' },
      { label: 'Сохранить', primary: true, action: async close => {
        if (hidden.size >= order.length) return toast('Оставьте хотя бы одну колонку', { type: 'error' });
        await save({ order, hidden: order.filter(id => hidden.has(id)) });
        close();
        toast('Доска команды сохранена');
      } },
    ],
  });
}

function renderColumns(board) {
  const done = beginRender();
  board.classList.remove('lanes');
  const tasks = filterTasks();
  const filtered = tasks.length !== S.board.tasks.filter(t => !t.archived && !(hidingOld() && staleDone(t))).length || S.filters.archived;
  fill(board, boardColumns(tasks).map(col => {
    const items = tasks.filter(t => colById(t.status).id === col.id).sort(byPriority());
    const quickHere = S.quick.status === col.id && S.quick.dept == null;
    // по 40 карточек: длинная колонка «Готово» не рисует сотни карточек разом
    const cap = colShown[shownKey(col.id)] || COL_PAGE;
    const doneMore = col.kind === 'done' && S.board.doneTotal != null && !filtered ? S.board.doneTotal - loadedDone() : 0;
    return h('section', { class: 'col', style: { '--cc': colColor(col) } },
      colHead(col, items.length + Math.max(0, doneMore)),
      makeList(items.slice(0, cap), col.id, null, !quickHere && (S.route.team ? 'Здесь пусто' : filtered ? 'Нет задач по фильтру' : 'Пусто')),
      moreButton(col, items.length, Math.min(cap, items.length)),
      oldDoneToggle(col),
      quickAddEl(col.id, null));
  }));
  done();
}

/** Дорожки: строки по отделам, внутри — те же колонки. */
function renderLanes(board) {
  const done = beginRender();
  board.classList.add('lanes');
  const tasks = filterTasks();
  const cols = boardColumns(tasks);
  // Дорожки по типу (запросы CEO / задачи и этапы), по приложениям или по отделам
  const byKind = S.lanes === 'kind', byApp = S.lanes === 'app';
  const laneKind = t => (t.kind === 'request' ? 'request' : '');
  let lanes, orphan = [];
  if (byKind) {
    lanes = [{ id: 'request', name: TASK_KINDS.request.plural, color: TASK_KINDS.request.color },
      { id: '', name: 'Задачи', color: 'var(--border-strong)' }].filter(l => tasks.some(t => laneKind(t) === l.id));
  } else if (byApp) {
    lanes = [...new Set(tasks.map(t => t.appId).filter(Boolean))].map(id => appById(id) || { id, name: 'Приложение', color: '' })
      .sort((a, b) => a.name.localeCompare(b.name)).map(a => ({ id: a.id, name: a.name, color: a.color || 'var(--border-strong)' }));
    orphan = tasks.filter(t => !t.appId);
    if (orphan.length) lanes.push({ id: '', name: 'Без приложения', color: 'var(--border-strong)' });
  } else {
    lanes = activeDepts().map(d => ({ id: d.id, name: d.name, color: d.color }))
      .filter(l => !S.filters.depts.length || S.filters.depts.includes(l.id));
    orphan = tasks.filter(t => !deptById(t.departmentId) || deptById(t.departmentId).archived);
    if (orphan.length && !S.filters.depts.length) lanes.push({ id: '', name: 'Без позиции', color: 'var(--border-strong)' });
  }

  const grid = h('div', { class: 'lanes-grid', style: { gridTemplateColumns: `repeat(${cols.length}, minmax(216px, 1fr))` } },
    cols.map(col => h('div', { class: 'lane-col-head', style: { '--cc': colColor(col) } },
      colHead(col, tasks.filter(t => colById(t.status).id === col.id).length), oldDoneToggle(col))));

  for (const lane of lanes) {
    const inLane = byKind ? tasks.filter(t => laneKind(t) === lane.id) : byApp ? (lane.id ? tasks.filter(t => t.appId === lane.id) : orphan)
      : lane.id ? tasks.filter(t => t.departmentId === lane.id) : orphan;
    const collapsed = S.collapsedLanes.has(lane.id);
    grid.append(h('button', {
      class: 'lane-head' + (collapsed ? ' collapsed' : ''), style: { gridColumn: '1 / -1' },
      onclick: () => { collapsed ? S.collapsedLanes.delete(lane.id) : S.collapsedLanes.add(lane.id); renderTasks(); },
    }, icon('chevron', 14), h('span', { class: 'dot', style: { background: lane.color } }), lane.name, h('span', { class: 'col-count' }, inLane.length)));
    if (collapsed) continue;
    for (const col of cols) {
      const items = inLane.filter(t => colById(t.status).id === col.id).sort(byPriority());
      grid.append(h('div', { class: 'lane-cell' },
        // в дорожках по типу перенос между дорожками тип не меняет — список как у колонки
        makeList(items, col.id, byKind || byApp ? null : lane.id, null),
        !byKind && !byApp && quickAddEl(col.id, lane.id, true)));
    }
    grid.append(h('div'));
  }
  fill(board, lanes.length ? grid : h('div', { class: 'card-box empty-state' }, h('h2', null, 'Нет позиций'), h('p', null, 'Позиции настраиваются в Настройки → Люди и доступы → Позиции.')));
  done();
}

function onDragEnd(evt) {
  // плейсхолдер «Пусто» — не карточка; убираем сразу, иначе он на миг виден под брошенной картой и та прыгает при перерисовке
  const ph = evt.to.querySelector(':scope > .col-empty');
  if (ph) ph.remove();
  if (evt.from === evt.to && evt.oldIndex === evt.newIndex) return;
  const t = taskById(evt.item.dataset.id);
  if (!t) return;
  const ids = [...evt.to.querySelectorAll('.card')].map(c => c.dataset.id);
  const i = ids.indexOf(t.id);
  const prev = taskById(ids[i - 1]), next = taskById(ids[i + 1]);
  const patch = { order: between(prev && prev.order, next && next.order) };
  if (evt.to.dataset.status !== t.status) patch.status = evt.to.dataset.status;
  if (evt.to.dataset.lane && evt.to.dataset.dept !== (t.departmentId || '')) patch.departmentId = evt.to.dataset.dept;
  // Участник не может сменить статус, пока не заполнены обязательные поля — возвращаем и открываем карточку
  const missing = patch.status && !isStaff() && missingFor(t, patch.status);
  // В «готово» с открытым чеклистом участнику нельзя (если так настроен юнит) — возвращаем карточку на место
  const openCl = patch.status && !isStaff() && S.board.unit.settings.checklistBeforeDone && colById(patch.status).kind === 'done'
    && (t.checklist || []).some(i => !i.done);
  if (openCl) {
    setTimeout(() => {
      renderTasks();
      toast('Сначала закройте чеклист', { type: 'error' });
      navigate({ unit: S.board.unit.id, mode: S.route.mode, task: t.id });
    }, 0);
    return;
  }
  if (missing && missing.length) {
    setTimeout(() => {
      renderTasks();
      toast('Сначала заполните: ' + missing.map(f => f.name).join(', '), { type: 'error' });
      navigate({ unit: S.board.unit.id, mode: S.route.mode, task: t.id });
    }, 0);
    return;
  }
  setTimeout(() => patchTask(t, patch, { noCheck: true }), 0); // перерисовка после того, как Sortable закончит
}

/** Позиции на карточке: одна чипом, остальные — «+N» (полный список — в подсказке), чтобы низ карточки не разъезжался на несколько строк */
function posChips(ids) {
  const ds = ids.map(deptById).filter(Boolean);
  if (ds.length <= 1) return ds.map(d => deptChip(d.id));
  return [deptChip(ds[0].id), h('span', { class: 'chip tag dept-more', title: ds.map(d => d.name).join(', ') }, '+' + (ds.length - 1))];
}

export function deptChip(id) {
  const d = deptById(id);
  return d && h('span', { class: 'chip tag dept-chip', title: 'Позиция', style: { '--dc': d.color } }, d.name);
}

/* ---------- что показывать на карточках доски: у каждого своё (people.prefs.cardShow), меню «⋯» на карточке ---------- */

const CARD_PARTS = [
  ['key', 'Ключ задачи (MVP-8)'], ['app', 'Приложение'], ['sub', 'Этап / запрос и прогресс'], ['prio', 'Приоритет'],
  ['pos', 'Позиция (UX/UI Designer…)'], ['fields', 'Поля карточки (теги)'], ['links', 'Иконки ссылок'],
  ['checklist', 'Чеклист и подзадачи'], ['comments', 'Комментарии'], ['due', 'Срок'], ['assignee', 'Исполнитель'],
];
// по умолчанию — как в макете B01: иконки ссылок выключены (включаются в «⋯ → Что показывать»)
const CARD_OFF = new Set(['links', 'key']); // макет B01: ключа на карточке нет (он в открытой карточке)
export const cardShow = () => ({ ...Object.fromEntries(CARD_PARTS.map(([k]) => [k, !CARD_OFF.has(k)])), ...(((me() || {}).prefs || {}).cardShow || {}) });
function setCardShow(patch, redraw = renderTasks) {
  const p = me();
  const next = { ...cardShow(), ...patch };
  if (p) p.prefs = { ...(p.prefs || {}), cardShow: next };
  send('setMyPrefs', { personId: S.meId, prefs: { cardShow: next } }).catch(showErr);
  redraw();
}
/** «⋯» на карточке: галочки — что видно на всех карточках досок; меню не закрывается, пока отмечаешь. Действия — пункт внизу и правый клик. */
function cardViewMenu(anchor, t, env) {
  const box = h('div');
  const paint = () => {
    const show = cardShow();
    fill(box, CARD_PARTS.map(([k, label]) => h('button', { class: 'menu-item aud-item card-show-item' + (show[k] ? ' on' : ''), role: 'menuitemcheckbox', 'aria-checked': String(!!show[k]),
      onclick: e => { e.stopPropagation(); setCardShow({ [k]: !show[k] }, env.redraw); paint(); } },
    h('span', { class: 'aud-check' }, show[k] && icon('check', 13)), label)),
    env.actions && [h('div', { class: 'menu-sep' }),
      h('button', { class: 'menu-item', onclick: e => { e.stopPropagation(); closeMenu(); env.actions(anchor, t); } }, icon('more', 14), 'Действия с задачей…')]);
  };
  paint();
  menu(anchor, [{ title: 'Что показывать на карточках' }, box]);
}

/**
 * Окружение карточки. Карточка одна для всех досок: на доске юнита — из S.board,
 * на «Моих задачах» (задачи разных юнитов) — своё, см. myboard.js.
 */
const boardEnv = () => ({
  key: taskKey, builtins: S.board.unit.settings.builtins, fields: activeFields(), missing: missingNext, done: taskDone, byId: taskById,
  kids: id => S.board.tasks.filter(x => x.parentId === id && !x.archived),
  open: t => navigate({ unit: S.board.unit.id, mode: S.route.mode, task: t.id }),
  actions: (anchor, t) => cardMenu(anchor, t), pick: true, redraw: renderTasks,
});

// сколько висит (Jackson, 2026-12-01): заявка на аккаунт и запрос бэкенда — с создания, тексты — с начала этапа; «· 3 д», «· сегодня»
const agoDays = iso => { const t = Date.parse(iso || ''); return t ? Math.max(0, Math.floor((Date.now() - t) / 864e5)) + ' д' : ''; };
/** Тип задачи для «Все задачи · New Apps · Update»: у запроса — его тип, у этапов и частей — по названию «App - [New App] …». */
export function reqTypeOf(t) {
  if (t.kind === 'request') return t.requestType === 'new_app' ? 'new_app' : t.requestType === 'update' ? 'update' : '';
  const s = String(t.title || '');
  return /\[New App/i.test(s) ? 'new_app' : /\[Update #/i.test(s) ? 'update' : '';
}
function typeSwitch() {
  const f = S.filters;
  const item = (v, label, ic) => h('button', { class: 'vs-item' + ((f.ptype || '') === v ? ' on' : ''), onclick: () => { f.ptype = v; renderTasks(); drawTypeSwitch(); } }, icon(ic, 14), label);
  return h('nav', { class: 'view-switch type-switch', 'aria-label': 'Тип задач' },
    item('', 'Все задачи', 'board'), item('new_app', 'New Apps', 'list'), item('update', 'Update', 'rocket'));
}
function drawTypeSwitch() { const el = document.querySelector('.type-switch'); if (el) el.replaceWith(typeSwitch()); }
const TYPE_BADGE = { new_app: 'New App', update: 'Update' };

/**
 * «Запросы (N/M)» на карточке (макет B01): тексты, аккаунт, бэкенд — сколько висит и кто делает; по умолчанию свёрнуто, раскрытие запоминается на вкладку.
 * Строка — только у запрошенного: тексты, если есть этап текстов; аккаунт — по заявке; бэкенд — по запросу.
 */
// раскрытые «Запросы» (по умолчанию все свёрнуты — решение владельца 2026-12-01); подсветка плашки — только у раскрытых
const REQ_OPEN = new Set();
function requestsBlock(t) {
  const f = t.flags;
  const rows = [
    f.texts && { ic: 'edit', name: 'Тексты', done: f.texts === 'done', at: f.textsAt, who: f.textsWho },
    f.animation && { ic: 'zap', name: 'Анимации', done: f.animation === 'done', at: f.animationAt, who: f.animationWho },
    (f.account === 'pending' || f.account === 'done') && { ic: 'lock', name: 'Аккаунт', done: f.account === 'done', at: f.accountAt, who: f.accountWho },
    (f.backend === 'open' || f.backend === 'done') && { ic: 'code', name: 'Бэкенд', done: f.backend === 'done', at: f.backendAt, who: f.backendWho },
  ].filter(Boolean);
  if (!rows.length) return null;
  const doneN = rows.filter(r => r.done).length;
  const box = h('div', { class: 'card-reqs' + (REQ_OPEN.has(t.id) ? '' : ' folded') });
  const head = h('button', { class: 'card-reqs-head', 'aria-expanded': String(REQ_OPEN.has(t.id)), onkeydown: e => e.stopPropagation(), onclick: e => {
    e.stopPropagation();
    REQ_OPEN.has(t.id) ? REQ_OPEN.delete(t.id) : REQ_OPEN.add(t.id);
    box.classList.toggle('folded', !REQ_OPEN.has(t.id));
    e.currentTarget.setAttribute('aria-expanded', String(REQ_OPEN.has(t.id)));
  } },
    icon('checklist', 16), h('span', null, `Запросы (${doneN}/${rows.length})`), h('span', { class: 'spacer' }), icon('chevron', 14));
  const list = h('div', { class: 'card-reqs-list' }, rows.map(r => h('div', { class: 'card-req' + (r.done ? ' done' : '') },
    h('span', { class: 'card-req-main' }, icon(r.ic, 13), h('span', null, r.done ? r.name : r.name + ' · ' + (agoDays(r.at) || 'не начаты'))),
    r.done && h('span', { class: 'card-req-ok' }, 'Готов'),
    h('span', { class: 'spacer' }),
    r.who ? avatar(personById(r.who), 'sm') : h('span'))));
  fill(box, head, list);
  return box;
}

/**
 * Название на карточке: длинную тему сокращаем посередине названия, чтобы приложение, тип и хвост-отдел («- iOS») были видны всегда
 * («CARROT Weather - [Update #1: Новые виджеты для экрана…] - iOS»); полное — в подсказке и в карточке задачи.
 */
function cardTitle(title) {
  const p = parseTitle(title);
  if (!p) return title;
  // номер апдейта на доске не пишем («[Update #1: Prod UPD]» → «[Prod UPD]»): тип — меткой Update, номер — в открытой карточке
  let type = p.type.replace(/^Update\s*#\d+\s*:?\s*/i, '');
  if (type.length > 48) type = type.slice(0, 46).trimEnd() + '…';
  if (type === p.type && p.type.length <= 48) return title;
  return p.app + (type ? ` - [${type}]` : '') + (p.dept ? ` - ${p.dept}` : '');
}

/** Исполнители открытых этапов запроса (что сейчас в работе) — для фильтра «Исполнитель». */
function stageAssignees(r) {
  return S.board.tasks.filter(x => x.parentId === r.id && x.num !== 0 && !x.archived && !taskDone(x) && x.assigneeId).map(x => x.assigneeId);
}

export function taskCard(t, inLane, env = boardEnv()) {
  const show = cardShow();
  const done = env.done(t);
  // приложение карточки — у любой задачи: этапа, запроса, обычной; иконка и название; если имя уже в заголовке — не дублируем
  const reqApp = appById(t.appId || (t.parent && (t.parent.appId || t.parent.app_id)));
  const reqAppLine = show.app && reqApp && !(t.title || '').includes(reqApp.name) && h('div', { class: 'card-app', title: 'Приложение' },
    reqApp.iconUrl ? h('img', { class: 'uc-icon app-img xs', src: reqApp.iconUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : h('span', { class: 'uc-icon xs', style: { background: reqApp.color || 'var(--muted)' }, 'aria-hidden': 'true' }, reqApp.name.slice(0, 1).toUpperCase()),
    h('span', null, reqApp.name));
  const B = env.builtins;
  const ptype = reqTypeOf(t);
  const fields = env.fields;
  const missing = env.missing(t);
  const pf = fields.find(f => f.role === 'priority' && f.type === 'select');
  const prio = pf && priorityOf(t, pf);
  const prioEl = show.prio && prio && prioMark(prio.opt, (pf.options || []).indexOf(prio.opt), (pf.options || []).length, 15);
  const cl = t.checklist || [];
  const clDone = cl.filter(i => i.done).length;
  const due = show.due && !B.dueDate.hidden && dueInfo(t.dueDate, done);
  // этап, который ждёт незакрытые предыдущие (зависимости — задачи этого же юнита)
  const waits = done ? [] : (t.dependsOn || []).map(env.byId).filter(d => d && !env.done(d)).map(d => stageName(d.title));
  // у запроса — на каком он этапе сейчас: открытые этапы, которые уже не ждут предыдущих (вне юнита — готовый список с сервера)
  const nowKids = t.kind !== 'request' || done || t.now ? [] : env.kids(t.id).filter(x => !env.done(x)
    && !(x.dependsOn || []).map(env.byId).some(d => d && !env.done(d)));
  const nowSteps = t.kind !== 'request' || done ? [] : t.now ? t.now : nowKids.map(x => stageName(x.title));
  const nowText = nowSteps.length ? 'В работе: ' + nowSteps.slice(0, 2).join(', ') + (nowSteps.length > 2 ? ` +${nowSteps.length - 2}` : '') : '';
  // исполнитель запроса на карточке — люди текущих этапов (до двух), а не тот, на кого заведён запрос
  const people = !show.assignee || B.assignee.hidden ? [] : nowKids.length
    ? [...new Set(nowKids.map(x => x.assigneeId).filter(Boolean))].map(personById).filter(Boolean) : [personById(t.assigneeId)].filter(Boolean);
  const chips = [
    // у запроса — позиции этапов, которые сейчас в работе (дизайн закрыт — чипа дизайнера нет)
    ...(show.pos && !B.department.hidden && !inLane ? posChips(nowKids.length ? [...new Set(nowKids.map(x => x.departmentId).filter(Boolean))] : [t.departmentId]) : []),
    ...(show.fields ? fields.filter(f => f.showOnCard && f.role !== 'priority').flatMap(f => fieldChip(f, t)) : []),  // приоритет — шевроном
  ].filter(Boolean);

  // чеклист, подзадачи, комментарии, ссылки — иконками в строке метки типа, справа (не внизу у позиции)
  const metaIcons = [
    show.checklist && cl.length > 0 && h('span', { class: 'meta-ic' + (clDone === cl.length ? ' done' : ''), title: 'Чеклист' }, clDone + '/' + cl.length),
    show.checklist && t.tree && !TASK_KINDS[t.kind] && h('span', { class: 'meta-ic tree-ic' + (t.tree.done === t.tree.total ? ' done' : t.tree.overdue ? ' late' : ''),
      title: `Подзадачи ниже: готово ${t.tree.done} из ${t.tree.total}` + (t.tree.overdue ? `, просрочено ${t.tree.overdue}` : '') }, icon('tree', 13), t.tree.done + '/' + t.tree.total),
    show.comments && t.commentCount > 0 && h('span', { class: 'meta-ic', title: 'Комментарии' }, icon('message', 13), t.commentCount),
    ...(show.links ? visibleLinkFields() : []).filter(f => t.links && t.links[f.id]).map(f => h('a', {
      class: 'meta-ic card-link', href: safeUrl(t.links[f.id]), target: '_blank', rel: 'noopener noreferrer', title: f.name,
      onclick: e => e.stopPropagation(), onpointerdown: e => e.stopPropagation(),
    }, icon(f.kind === 'link' ? 'link' : f.kind, 13))),
  ].filter(Boolean);
  const subText = show.sub && ((t.parent && !(t.title || '').startsWith(t.parent.title)) || TASK_KINDS[t.kind] || waits.length > 0);

  return h('article', {
    class: 'card' + (t.archived ? ' archived' : '') + (done ? ' done' : '') + (t._temp ? ' temp' : '') + (canEditTask(t) ? '' : ' locked')
      + (show.prio && prio ? ' prio' : '') + (env.pick && picked.has(t.id) ? ' picked' : '') + (env.cls ? env.cls(t) : ''),
    style: show.prio && prio ? { '--prio': prio.opt.color } : null, dataset: { id: t.id }, tabindex: '0', title: env.hint ? env.hint(t) : null,
    // Ctrl / ⌘ + клик — выделить для массового редактирования; обычный клик — открыть
    onclick: e => { if (t._temp) return; if (env.pick && (e.metaKey || e.ctrlKey)) { e.preventDefault(); togglePick(t, e.currentTarget); return; } if (env.pick && picked.size) { clearPicked(); } env.open(t); },
    onkeydown: e => { if (e.key === 'Enter' && !t._temp) env.open(t); },
    oncontextmenu: e => { if (t._temp || !env.actions) return; e.preventDefault(); env.actions({ x: e.clientX, y: e.clientY }, t); },
  },
  // макет «B01 · Доска юнита» (2026-12-01): сверху ключ и приоритет, ниже название; слева полоса цвета приоритета
  h('div', { class: 'card-head' + (show.key && !t._temp ? '' : ' nokey') },
    show.key && !t._temp ? h('span', { class: 'card-key', title: 'Ключ задачи' }, env.key(t)) : h('span'),
    h('span', { class: 'spacer' }),
    missing.length > 0 && h('span', { class: 'warn-ic', title: 'Для следующей колонки заполните: ' + missing.map(f => f.name).join(', ') }, icon('alert', 13)),
    t.archived && h('span', { class: 'badge' }, 'архив'),
    !t._temp && h('button', {
      class: 'icon-btn sm card-more', title: 'Что показывать на карточках · действия — правый клик',
      onclick: e => { e.stopPropagation(); cardViewMenu(e.currentTarget, t, env); },
    }, icon('more'))),
  // у апдейта — иконка приложения слева от названия (макет B01)
  h('div', { class: 'card-top' },
    // нет картинки у приложения — плитка с первой буквой в его цвете (как в списке приложений)
    ptype === 'update' && reqApp && (reqApp.iconUrl
      ? h('img', { class: 'card-app-ic', src: reqApp.iconUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : h('span', { class: 'card-app-ic letter', style: { background: reqApp.color || 'var(--muted)' }, 'aria-hidden': 'true' }, reqApp.name.slice(0, 1).toUpperCase())),
    h('div', { class: 'card-title', title: t.title }, cardTitle(t.title))),
  // тема запроса — уже в названии «App - [Update #3: тема] - Design», второй строкой не повторяем
  // этап разработки: технические метки — аккаунт в сторе (у New App) и бэкенд
  // доработка по багам QA: на карточке видно, что это возврат с баг-репортом, а не новая задача
  (() => { const b = (t.bugs || []).filter(x => !x.closedAt && !x.fixedAt).pop(); return b && !done && h('div', { class: 'card-bug' }, icon('alert', 12), `Баг-репорт №${b.n}`); })(),
  reqAppLine,
  // вторая строка, как в макете: «откуда · состояние» — запрос CEO у этапа, «Запрос · 0 из 7» у самого запроса
  // метка типа «New App» / «Update» — перед «В работе: …» (макет B01)
  (TYPE_BADGE[ptype] || subText || metaIcons.length > 0) && h('div', { class: 'card-sub', title: t.parent ? t.parent.unit.name + ' · ' + t.parent.key : '' },
    TYPE_BADGE[ptype] && h('span', { class: 'type-badge ' + ptype }, TYPE_BADGE[ptype]),
    // иконки — сразу за меткой типа, не у правого края
    metaIcons.length > 0 && h('span', { class: 'card-sub-ic' }, metaIcons),
    subText && h('span', { class: 'card-sub-text' },
    // родитель — если его ещё не видно в названии (этап «App - [Update #3] - Design» уже начинается с запроса)
    // у запроса — только «В работе: …» (макет B01); без текущих этапов — «Запрос · N из M»
    [t.parent && !(t.title || '').startsWith(t.parent.title) && t.parent.title, !t.parent && TASK_KINDS[t.kind] && !nowText && TASK_KINDS[t.kind].short + (t.tree ? ` · ${t.tree.done} из ${t.tree.total}` : ''),
      nowText && h('span', { class: 'card-now', title: 'Этапы в работе: ' + nowSteps.join(', ') }, nowText),
      waits.length > 0 && h('span', { title: 'Этап ждёт: ' + waits.join(', ') }, 'ждёт')].filter(Boolean)
      .flatMap((x, i) => (i ? [' · ', x] : [x]))),),
  // низ: позиция, чеклист, остальное — тихим текстом; срок только когда горит; справа приоритет и исполнитель
  h('div', { class: 'card-foot' }, h('div', { class: 'card-foot-l' },
    due && due.cls && h('span', { class: 'due ' + due.cls, title: due.hint }, due.text),
    chips,
    ), h('div', { class: 'card-foot-r' }, prioEl, people.length > 0 && h('span', { class: 'card-avatars', title: people.map(x => x.name).join(', ') }, people.slice(0, 2).map(x => avatar(x, 'sm')), people.length > 2 && h('span', { class: 'card-avatars-more' }, '+' + (people.length - 2))))),
  // «Запросы (N/M)» — под основной строкой (макет B01)
  !done && t.flags && requestsBlock(t),
  env.extra && env.extra(t));
}

export function fieldChip(f, t) {
  const v = t.fields[f.id];
  if (isEmpty(v)) return null;
  const optChip = o => h('span', { class: 'chip tag', title: f.name, style: { '--dc': o.color } }, o.name);
  switch (f.type) {
    case 'select': { const o = optById(f, v); return o ? optChip(o) : null; }
    case 'multiselect': return (Array.isArray(v) ? v : []).map(id => optById(f, id)).filter(Boolean).map(optChip);
    case 'date': return h('span', { class: 'chip', title: f.name }, icon('calendar', 11), fmtValue(f, v));
    case 'checkbox': return v ? h('span', { class: 'chip', title: f.name }, icon('check', 11), f.name) : null;
    case 'person': { const p = personById(v); return p ? h('span', { class: 'chip', title: f.name }, f.name + ': ' + p.name) : null; }
    case 'url': return h('span', { class: 'chip', title: String(v) }, icon('arrow', 11), f.name);
    case 'longtext': return null;
    default: return h('span', { class: 'chip', title: f.name }, f.name + ': ' + String(v).slice(0, 40));
  }
}

export function cardMenu(anchor, t) {
  const cols = columns().filter(c => c.id !== t.status);
  const B = S.board.unit.settings.builtins;
  const open = { label: 'Открыть', icon: 'arrow', action: () => navigate({ unit: S.board.unit.id, mode: S.route.mode, task: t.id }) };
  // Из «Готово» — быстро вернуть в работу (в последнюю колонку перед готовыми)
  const back = taskDone(t) && [...columns()].reverse().find(c => c.kind !== 'done');
  const reopen = back && canEditTask(t) && { label: `Вернуть в «${back.name}»`, icon: 'back', action: () => patchTask(t, { status: back.id }) };
  const recall = canRecall(t) && { label: 'Забрать из ревью', icon: 'back', action: () => recallReview(t) };
  if (!isStaff()) {
    // Участник: открыть и (в своей задаче) перенести в колонку
    return menu(anchor, [open, reopen, recall, ...(canEditTask(t) ? [{ sep: true }, { title: 'Переместить' },
      ...cols.map(c => ({ label: c.name, icon: KIND_ICONS[c.kind], action: () => patchTask(t, { status: c.id }) }))] : [])]);
  }
  menu(anchor, [
    open,
    reopen,
    recall,
    { sep: true },
    { title: 'Переместить' },
    ...cols.map(c => ({ label: c.name, icon: KIND_ICONS[c.kind], action: () => patchTask(t, { status: c.id }) })),
    !B.department.hidden && activeDepts().length > 0 && { sep: true },
    !B.department.hidden && activeDepts().length > 0 && { title: 'Позиция' },
    ...(!B.department.hidden ? activeDepts().filter(d => d.id !== t.departmentId).map(d => h('button', {
      class: 'menu-item', onclick: () => { closeMenu(); patchTask(t, { departmentId: d.id }); },
    }, h('span', { class: 'dot', style: { background: d.color, margin: '0 4px' } }), d.name)) : []),
    { sep: true },
    !B.assignee.hidden && S.meId && t.assigneeId !== S.meId && { label: 'Назначить на меня', icon: 'user', action: () => patchTask(t, { assigneeId: S.meId }) },
    !B.assignee.hidden && t.assigneeId && { label: 'Снять исполнителя', icon: 'x', action: () => patchTask(t, { assigneeId: '' }) },
    { label: 'Дублировать', icon: 'copy', action: () => duplicateTask(t) },
    // запрос CEO и этапы приложения удаляет (и запрос убирает в архив) только CEO
    (t.kind !== 'request' || isSuper()) && { label: t.archived ? 'Вернуть из архива' : 'В архив', icon: 'archive', action: () => patchTask(t, { archived: !t.archived }) },
    { sep: true },
    (!['request', 'stage'].includes(t.kind) || isSuper()) && { label: 'Удалить', icon: 'trash', danger: true, action: () => deleteTaskUndoable(t) },
  ]);
}

/* ================= Колонки: добавление и настройка ================= */

/** Сохраняет новый набор колонок юнита. remap — куда перенести задачи из удалённых колонок. */
export async function saveColumns(cols, remap) {
  const u = S.board.unit;
  const saved = await send('updateUnit', { id: u.id, settings: { ...u.settings, columns: cols }, statusRemap: remap || {} });
  Object.assign(u, saved);
  const lu = unitById(u.id);
  if (lu) Object.assign(lu, { settings: saved.settings });
  if (remap && Object.keys(remap).length) await reloadBoard();
  else renderTasks();
}

function columnMenu(anchor, col) {
  const cols = columns();
  const i = cols.findIndex(c => c.id === col.id);
  const patch = changes => saveColumns(cols.map(c => (c.id === col.id ? { ...c, ...changes } : { ...c }))).catch(showErr);
  const move = dir => {
    const next = cols.map(c => ({ ...c }));
    next.splice(i + dir, 0, next.splice(i, 1)[0]);
    saveColumns(next).catch(showErr);
  };
  const colors = h('div', { class: 'colors menu-colors' },
    h('button', {
      class: 'swatch auto' + (!col.color ? ' on' : ''), title: 'По типу колонки', style: { background: KIND_COLORS[col.kind] },
      onclick: () => { closeMenu(); patch({ color: '' }); },
    }, 'A'),
    PALETTE.map(c => h('button', { class: 'swatch' + (col.color === c ? ' on' : ''), style: { background: c }, onclick: () => { closeMenu(); patch({ color: c }); } })));
  menu(anchor, [
    { label: 'Переименовать', icon: 'edit', action: async () => { const name = await promptDlg('Переименовать колонку', 'Название', col.name); if (name && name !== col.name) patch({ name }); } },
    { title: 'Тип колонки' },
    ...KINDS.map(k => ({ label: h('span', { class: 'fm-row' }, KIND_LABELS[k], col.kind === k && icon('check', 14)), icon: KIND_ICONS[k], action: () => { if (col.kind !== k) patch({ kind: k }); } })),
    { title: 'Цвет' },
    colors,
    { sep: true },
    i > 0 && { label: 'Сдвинуть влево', icon: 'back', action: () => move(-1) },
    i < cols.length - 1 && { label: 'Сдвинуть вправо', icon: 'arrow', action: () => move(1) },
    cols.length > 1 && { label: 'Удалить колонку', icon: 'trash', danger: true, action: () => deleteColumn(col) },
  ]);
}

export async function deleteColumn(col) {
  const rest = columns().filter(c => c.id !== col.id);
  const count = S.board.tasks.filter(t => colById(t.status).id === col.id).length;
  if (!count) {
    if (await confirmDlg('', { title: `Удалить колонку «${col.name}»?`, ok: 'Удалить', danger: true })) saveColumns(rest.map(c => ({ ...c }))).catch(showErr);
    return;
  }
  const target = h('select', { class: 'inp' }, rest.map(c => h('option', { value: c.id }, c.name)));
  modal({
    title: `Удалить колонку «${col.name}»`,
    cls: 'dlg',
    body: [
      h('p', { class: 'hint' }, `В колонке ${count} ${count === 1 ? 'задача' : count < 5 ? 'задачи' : 'задач'}. Куда их перенести?`),
      field('Перенести в', target),
    ],
    actions: [
      { label: 'Отмена' },
      { label: 'Удалить и перенести', danger: true, action: async close => { await saveColumns(rest.map(c => ({ ...c })), { [col.id]: target.value }); close(); } },
    ],
  });
}

/* ---------- быстрое создание ---------- */

function openQuickAdd(status, dept) {
  if (S.route.mode !== 'board') return openCreateTask({ status });
  S.quick = { status, dept, text: '' };
  renderTasks();
}

// клик мимо пустого поля быстрого создания закрывает его
document.addEventListener('mousedown', e => {
  if (!S.quick || !S.quick.status || S.quick.text.trim() || !S.board) return;
  if (e.target.closest('.quick, .quick-btn, .col-head, .modal, .menu')) return;
  S.quick = { status: null, dept: null, text: '' };
  renderTasks();
});

function quickAddEl(status, dept, compact) {
  if (!isStaff()) return null;
  if (S.quick.status !== status || S.quick.dept !== dept) {
    // в колонке кнопки «+ Задача» нет — есть плюсик в шапке колонки; в строках группировки — маленький плюс
    return compact ? h('button', { class: 'quick-btn compact', title: 'Добавить задачу', onclick: () => openQuickAdd(status, dept) }, icon('plus', 14)) : null;
  }
  const cancel = () => { S.quick = { status: null, dept: null, text: '' }; renderTasks(); };
  const inp = h('textarea', {
    class: 'inp', rows: 2, placeholder: 'Название задачи', value: S.quick.text,
    oninput: e => { S.quick.text = e.target.value; },
    onkeydown: e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitQuick(status, dept); }
      else if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
    },
  });
  quickInput = inp;
  return h('div', { class: 'quick' }, inp,
    h('div', { class: 'quick-actions' },
      h('button', { class: 'btn primary sm', onclick: () => submitQuick(status, dept) }, 'Создать'),
      h('button', { class: 'btn ghost sm', onclick: cancel }, 'Отмена'),
      h('span', { class: 'hint', style: { marginLeft: 'auto' } }, 'Enter ↵')));
}

function submitQuick(status, dept) {
  const title = S.quick.text.trim();
  if (!title) return;
  S.quick.text = '';
  const unitId = S.board.unit.id;
  // на доске команды видны только задачи её людей: новая достаётся мне (если я в команде) или первому человеку команды;
  // людей нет — задача без исполнителя с позицией команды (такие тоже видны на её доске)
  const team = teamById(S.route.team);
  const crew = team ? teamPeople(team) : [];
  const assignee = team ? (crew.find(p => p.id === S.meId) || crew[0] || {}).id || '' : '';
  // на доске команды с позициями задача — всегда в отделе команды (иначе по правилу «только по отделу» пропадёт с этой же доски):
  // позиция исполнителя, если она из команды, иначе первая позиция команды
  const tDepts = team ? team.departmentIds || [] : [];
  // доска ASO: задача остаётся во вкладке, где её создали («Мета» / «Тексты»), что бы ни было в названии
  const asoStep = asoBoard(team) ? (asoView() === 'texts' ? 'aso_texts' : 'aso_meta') : '';
  const who = assignee && personById(assignee);
  // отдел дорожки / фильтра — только если он из отделов команды
  const ok = id => !!id && (!tDepts.length || tDepts.includes(id));
  const fromUi = [dept, S.filters.depts.length === 1 ? S.filters.depts[0] : ''].find(ok) || '';
  const departmentId = fromUi || (tDepts.length ? ((who && (who.positionIds || []).find(id => tDepts.includes(id))) || tDepts[0]) : '') || '';
  const t = {
    id: 'tmp_' + Math.random().toString(36).slice(2), _temp: true, unitId, num: 0, title, description: '',
    status, assigneeId: assignee, departmentId, step: asoStep, dueDate: '', fields: {}, checklist: [], archived: false, updatedAt: '', commentCount: 0,
    order: maxOrder(S.board.tasks.filter(x => x.status === status)) + 1,
  };
  S.board.tasks.push(t);
  renderTasks();
  send('createTask', { unitId, title, status, departmentId, ...(asoStep ? { step: asoStep } : {}), ...(assignee ? { assigneeId: assignee } : {}) }, real => {
    Object.assign(t, real);
    delete t._temp;
    if (S.board && S.board.unit.id === unitId) renderTasks();
  }).catch(e => {
    if (S.board) S.board.tasks = S.board.tasks.filter(x => x !== t);
    renderTasks();
    showErr(e);
  });
}

/* ================= Список ================= */

function renderList(container) {
  const B = S.board.unit.settings.builtins;
  const cols = [
    { key: 'key', label: 'Ключ', val: t => t.num, cell: t => h('span', { class: 'key-badge' }, taskKey(t)) },
    { key: 'title', label: B.title.label, cls: 't-title', val: t => t.title.toLowerCase(), cell: t => t.title },
    !B.department.hidden && {
      key: 'dept', label: B.department.label, val: t => (deptById(t.departmentId) || { order: 1e9 }).order,
      cell: t => h('span', { class: 'muted' }, (deptById(t.departmentId) || {}).name || '—'),
    },
    !B.assignee.hidden && {
      key: 'assignee', label: B.assignee.label, val: t => (personById(t.assigneeId) || { name: '￿' }).name.toLowerCase(),
      cell: t => { const p = personById(t.assigneeId); return p ? p.name : h('span', { class: 'muted' }, '—'); },
    },
    !B.dueDate.hidden && {
      key: 'due', label: B.dueDate.label, val: t => t.dueDate || '9999',
      cell: t => { const d = dueInfo(t.dueDate, taskDone(t)); return d ? h('span', { class: 'due ' + d.cls, title: d.hint }, d.text) : h('span', { class: 'muted' }, '—'); },
    },
    ...activeFields().filter(f => f.showOnCard && f.type !== 'longtext').map(f => ({
      key: f.id, label: f.name, val: t => fmtValue(f, t.fields[f.id]).toLowerCase(),
      cell: t => { const c = fieldChip(f, t); return c ? h('span', { class: 'chips' }, c) : h('span', { class: 'muted' }, '—'); },
    })),
  ].filter(Boolean);

  // Задачи сгруппированы по колонкам доски (в их порядке); сортировка по заголовку — внутри группы
  const sort = S.listSort;
  const col = cols.find(c => c.key === sort.key);
  // По умолчанию — как на доске: приоритет, затем ручной порядок
  const tasks = filterTasks().sort(col ? (a, b) => {
    const x = col.val(a), y = col.val(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  } : byPriority());
  const groups = columns().map(c => ({ c, list: tasks.filter(t => colById(t.status) === c), more: oldDoneToggle(c) }))
    .filter(g => g.list.length || g.more || (g.c.kind === 'done' && S.board.doneTotal != null && S.board.doneTotal > loadedDone()));
  const taskRow = t => h('tr', {
    class: (t.archived ? 'archived' : '') + (taskDone(t) ? ' done' : ''),
    onclick: () => { if (!t._temp) navigate({ unit: S.board.unit.id, mode: 'list', task: t.id }); },
    oncontextmenu: e => { e.preventDefault(); cardMenu({ x: e.clientX, y: e.clientY }, t); },
  }, cols.map(c => h('td', { class: (c.cls || '') + ' c-' + c.key }, c.cell(t))));

  fill(container, h('div', { class: 'page', style: { maxWidth: 'none' } },
    tasks.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'tasks unit-list' },
        h('thead', null, h('tr', null, cols.map(c => h('th', { class: 'c-' + c.key,
          onclick: () => { S.listSort = { key: c.key, dir: sort.key === c.key ? -sort.dir : 1 }; renderTasks(); },
        }, c.label, sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : '')))),
        groups.map(({ c, list, more }) => h('tbody', { class: 'grp' },
          h('tr', { class: 'grp-head' }, h('td', { colspan: cols.length },
            h('span', { class: 'grp-name' }, statusDot(colColor(c), 8), c.name + ' · ' + list.length))),
          // по 40 строк в группе, «Показать ещё» — как в колонках доски (в «Готово» догружает выполненные из базы)
          (() => {
            const cap = colShown[shownKey(c.id)] || COL_PAGE;
            const btn = moreButton(c, list.length, Math.min(cap, list.length));
            return [list.slice(0, cap).map(taskRow), btn && h('tr', { class: 'grp-more' }, h('td', { colspan: cols.length }, btn))];
          })(),
          more && h('tr', { class: 'grp-more' }, h('td', { colspan: cols.length }, more))))))
      : h('div', { class: 'card-box empty-state' },
        h('h2', null, S.board.tasks.length ? 'Ничего не найдено' : 'Задач пока нет'),
        h('p', null, S.board.tasks.length ? 'Попробуйте изменить фильтры.' : isStaff() ? 'Создайте первую задачу в этом юните.' : 'Здесь появятся задачи юнита, когда вас назначат.'),
        !S.board.tasks.length && isStaff() && h('button', { class: 'btn primary', onclick: () => openCreateTask() }, icon('plus', 15), 'Создать задачу'))));
}

/* ================= Изменение задач ================= */

/** Оптимистично применяет patch и отправляет на сервер. */
/** Задача на ревью, и отправил её я — могу забрать обратно (что-то забыл). */
export const canRecall = t => !!S.meId && t.reviewFrom === S.meId && t.status === (S.board.unit.settings.review || {}).column;

export function recallReview(t) {
  return send('recallReview', { id: t.id }).then(real => {
    Object.assign(t, real);
    renderTasks();
    if (S.panelTaskId === t.id) refreshPanel(t);
    toast('Задача снова у вас: «' + colName(t.status) + '»');
  }).catch(showErr);
}

export function patchTask(t, patch, opts = {}) {
  if (patch.status && patch.status !== t.status && !('order' in patch)) {
    patch.order = maxOrder(S.board.tasks.filter(x => x.status === patch.status)) + 1;
  }
  for (const k in patch) {
    if (k === 'fields') {
      for (const f in patch.fields) {
        if (patch.fields[f] === null) delete t.fields[f]; else t.fields[f] = patch.fields[f];
      }
    } else {
      t[k] = patch[k];
    }
  }
  renderTasks();
  const unitId = t.unitId;
  return send('updateTask',
    () => ({ id: t.id, unitId: t.unitId, patch, expectedUpdatedAt: opts.noCheck ? null : t.updatedAt }), // unitId — юнит грузится вместе с задачей
    real => {
      // Сервер мог назначить задачу на меня сам (ревью) — счётчик новых сразу, не дожидаясь пульса
      if (real.assigneeId === S.meId && t.assigneeId !== S.meId) { S.unread += 1; renderUnread(); }
      Object.assign(t, real);
      if (S.board && S.board.unit.id === unitId) renderTasks();
      if (S.panelTaskId === t.id) refreshPanel(t, { soft: true });
    }).catch(e => {
    if (e.code === 'CONFLICT' && e.data) return resolveConflict(t, patch, e.data);
    showErr(e);
    reloadBoard();
  });
}

async function resolveConflict(t, patch, server) {
  const overwrite = await confirmDlg(
    `Задачу ${taskKey(t)} только что изменил кто-то другой. Перезаписать вашим изменением или взять их версию?`,
    { ok: 'Перезаписать', cancel: 'Взять их версию', title: 'Конфликт изменений' });
  if (overwrite) {
    t.updatedAt = server.updatedAt;
    patchTask(t, patch);
  } else {
    Object.assign(t, server);
    renderTasks();
    if (S.panelTaskId === t.id) refreshPanel(t);
  }
}

export async function reloadBoard() {
  if (!S.board) return;
  try {
    await loadBoard(S.board.unit.id);
    renderTasks();
    if (S.panelTaskId) {
      if (taskById(S.panelTaskId)) openTask(S.panelTaskId); else closePanel();
    }
  } catch (e) {
    showErr(e);
  }
}

/*
 * Живые обновления доски: кто-то поменял задачу этого юнита — доска тихо перечитывается (свои правки эхом не приходят).
 * Не мешаем работе: пока вы тащите карточку, печатаете, открыто окно или меню — ждём и пробуем позже.
 */
let remoteTimer = null, remoteBusy = false, remoteAgain = false;
const boardBusy = () => {
  const a = document.activeElement;
  return isModalOpen() || isMenuOpen() || !!document.querySelector('.sortable-chosen, .sortable-ghost, .sortable-drag')
    || !!(a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable));
};
async function remoteReload() {
  remoteTimer = null;
  // по одной: пока идёт загрузка, новые изменения — одной повторной загрузкой после неё (иначе старый ответ перезапишет новый)
  if (remoteBusy) { remoteAgain = true; return; }
  remoteBusy = true;
  try { await remoteReloadOnce(); } finally {
    remoteBusy = false;
    if (remoteAgain) { remoteAgain = false; remoteTimer = setTimeout(remoteReload, 0); }
  }
}
async function remoteReloadOnce() {
  const b = S.board;
  if (!b || b.partial || b.lite || !S.route || S.route.unit !== b.unit.id) return;
  if (boardBusy()) { remoteTimer = setTimeout(remoteReload, 3000); return; }
  const id = b.unit.id, quick = S.quick;
  try { await loadBoard(id); } catch { return; }
  S.quick = quick;
  if (!S.route || S.route.unit !== id || boardBusy()) return;
  renderTasks();
  const t = S.panelTaskId && taskById(S.panelTaskId);
  if (t) refreshPanel(t, { soft: true });
}
document.addEventListener('tasks:remote', e => {
  const b = S.board;
  if (!b || b.partial || b.lite || !e.detail.units.includes(b.unit.id)) return;
  if (!remoteTimer) remoteTimer = setTimeout(remoteReload, 0);
});
