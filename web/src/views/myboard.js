/**
 * «Мои задачи» → вид «Доска» (раньше отдельный раздел «Моя доска», #/board): личное рабочее место. Только задачи, назначенные на меня (из всех юнитов).
 * Колонки: четыре обязательные — To Do / In Progress / Review / Done (одни у всех: по ним синхронизируется статус в юните)
 * и свои между ними (видны только мне; своя колонка считается той обязательной, что слева).
 * Перенос в In Progress / Done меняет статус задачи в юните, в Review — отдаёт на ревью (колонка ревью юнита, ревьюер — по позиции).
 * Свои колонки — people.prefs.myBoard.custom [{ id, name, group, color }]; по умолчанию их нет («Как у команды» — по кнопке).
 */
import Sortable from 'sortablejs';
import { S, me, personById, nameFrom, inAsoView, myDirection, activeTeams, between, todayStr, PALETTE, isStaff, LS, plural, priorityOf } from '../state.js';
import { $, h, icon, topbar, fill, modal, showErr, statusDot, statusIcon, confirmDlg, menu, closeMenu, toast, skeleton } from '../ui.js';
import { call, send } from '../api.js';
import { currentView } from '../router.js';
import { peekTask } from './task.js';
import { reviewButtons } from './review.js';
import { asoSwitch, taskCard } from './board.js';
import { typeOf, typeName, typeRank, myViewSeg } from './my.js';

/** Обязательные колонки: одинаковы у всех, их не убрать и не переставить. */
export const FIXED = [
  { id: 'c_todo', name: 'К выполнению', group: 'todo', color: 'var(--st-todo)' },
  { id: 'c_progress', name: 'В работе', group: 'progress', color: 'var(--st-progress)' },
  { id: 'c_review', name: 'В ревью', group: 'review', color: 'var(--review)' },
  { id: 'c_done', name: 'Готово', group: 'done', color: 'var(--st-done)' },
];
const GROUPS = FIXED.map(c => c.group);
const KIND_GROUP = { todo: 0, progress: 1, done: 3 };

/** Я — ASO-специалист (основная позиция ASO): на доске переключатель «Мета / Тексты». */
const isAso = () => myDirection() === 'meta'; // ASO-специалист (основная позиция) или CEO с направлением «Меты»

/** Шаблон моей команды (первая из моих команд, у которой он есть). */
function teamTemplate() {
  const mine = (me() && me().teamIds) || [];
  return activeTeams().find(x => mine.includes(x.id) && (x.boardTemplate || []).length) || null;
}

/**
 * Свои колонки из шаблона команды или прежней версии доски (этапы с типом todo / progress / done):
 * этапы с названием обязательной колонки задают группу и пропускаются; остальные встают после текущей группы.
 */
function fromStages(stages) {
  let g = 0;
  const out = [];
  for (const s of stages || []) {
    const fixed = FIXED.findIndex(c => c.name.toLowerCase() === String(s.name || '').trim().toLowerCase());
    if (fixed >= 0) { g = fixed; continue; }
    g = Math.max(g, KIND_GROUP[s.kind] ?? 1);
    out.push({ id: /^[a-z0-9_]{1,40}$/.test(s.id || '') && !s.id.startsWith('c_') ? s.id : 's' + Math.random().toString(36).slice(2, 8), name: s.name, group: GROUPS[g], color: s.color || '' });
  }
  return out;
}

/**
 * Мои свои колонки: сохранённые, иначе — из прежних этапов доски, иначе — только обязательные четыре.
 * Шаблон команды сам не подставляется (решение заказчика): человек добавляет свои колонки сам или «Как у команды».
 */
function myCustom() {
  const mb = (me() && me().prefs && me().prefs.myBoard) || null;
  if (mb && Array.isArray(mb.custom)) return mb.custom.filter(c => GROUPS.includes(c.group));
  if (mb && Array.isArray(mb.columns) && mb.columns.length) return fromStages(mb.columns);
  return [];
}

/** Все колонки по порядку: обязательная, за ней — свои этой группы. */
const allColumns = custom => FIXED.flatMap(f => [{ ...f, fixed: true }, ...custom.filter(c => c.group === f.group).map(c => ({ ...c, fixed: false }))]);

let sortables = [];
let mbQuery = '';
let mbUnit = '';
// тип задачи (запросы, этапы — Дизайн, Метаданные…, подзадачи, прочее) — как в «Моих задачах»; выбор запоминается
let mbType = LS.get('mbType', '');

export async function renderMyBoard() {
  const host = h('div', { class: 'board-wrap myboard' }, skeleton());
  const controls = h('div', { class: 'mb-controls' });
  const top = () => topbar([h('h1', null, 'Мои задачи')], [
    isStaff() && h('button', { class: 'btn primary', onclick: () => import('./task.js').then(m => m.openCreateTask()) }, 'Задача'),
  ]);
  fill($('#main'), top(), h('div', { class: 'view-body' }, controls, host));
  // готовые — по переключателю; выключен — с сервера их не берём вовсе
  let showDone = LS.get('mbShowDone', false) === true;
  const fetchBoard = () => call('getMyBoard', { personId: S.meId, today: todayStr(), withDone: showDone });
  let data;
  try {
    data = await fetchBoard();
  } catch (e) { showErr(e); return; }
  if (currentView() !== 'my') return;
  const doneToggle = h('button', { class: 'my-toggle', role: 'switch' });
  const paintDone = () => {
    doneToggle.setAttribute('aria-checked', String(showDone));
    fill(doneToggle, h('span', { class: 'sw' }), 'Показывать готовые', !showDone && data.doneHidden > 0 && h('span', { class: 'my-type-n' }, data.doneHidden));
  };
  const toggleDone = async () => {
    showDone = !showDone;
    LS.set('mbShowDone', showDone);
    paintDone();
    try { data = await fetchBoard(); } catch (e) { showErr(e); return; }
    if (currentView() !== 'my') return;
    data.onShowDone = toggleDone;
    paintDone(); drawControls(); drawTypes(); draw(host, data);
  };
  doneToggle.onclick = toggleDone;
  data.onShowDone = toggleDone;
  paintDone();
  $('#main .topbar').replaceWith(top()); // роль известна только после загрузки людей
  const drawControls = () => fill(controls,
    myViewSeg('board'),
    // ASO-специалист: две сущности работы — «Мета» и «Тексты», доска та же
    isAso() && asoSwitch(() => { drawControls(); drawTypes(); draw(host, data); }),
    h('label', { class: 'my-search' }, icon('search', 15),
      h('input', { type: 'search', placeholder: 'Поиск по задачам', value: mbQuery, oninput: e => { mbQuery = e.target.value; draw(host, data); } })),
    data.units.length > 1 && [
      h('button', { class: 'fchip' + (mbUnit ? '' : ' on'), onclick: () => { mbUnit = ''; drawControls(); draw(host, data); } }, 'Все юниты'),
      data.units.map(u => h('button', { class: 'fchip' + (mbUnit === u.id ? ' on' : ''), onclick: () => { mbUnit = mbUnit === u.id ? '' : u.id; drawControls(); draw(host, data); } },
        h('span', { class: 'dot', style: { background: u.color } }), u.name))],
    h('span', { class: 'spacer' }),
    doneToggle,
    h('button', { class: 'btn lg', onclick: () => editColumns(() => renderMyBoard()) }, icon('plus', 14), 'Своя колонка'));
  // фильтр по типу: кнопки с количеством (по выбранному юниту)
  const types = h('div', { class: 'my-types mb-types', role: 'radiogroup', 'aria-label': 'Тип задач' });
  controls.after(types);
  const drawTypes = () => {
    const pool = data.tasks.filter(t => (!mbUnit || t.unitId === mbUnit) && (!isAso() || inAsoView(t)));
    const counts = new Map();
    for (const t of pool) { const k = typeOf(t); counts.set(k, (counts.get(k) || 0) + 1); }
    const keys = [...counts.keys()].sort((a, b) => typeRank(a) - typeRank(b) || typeName(a).localeCompare(typeName(b), 'ru'));
    if (mbType && !counts.has(mbType)) mbType = '';
    types.hidden = keys.length < 2;
    fill(types, [['', 'Все', pool.length], ...keys.map(k => [k, typeName(k), counts.get(k)])].map(([k, label, n]) =>
      h('button', { class: 'fchip' + (mbType === k ? ' on' : ''), role: 'radio', 'aria-checked': String(mbType === k),
        onclick: () => { mbType = k; LS.set('mbType', k); drawTypes(); draw(host, data); } }, label, h('span', { class: 'my-type-n' }, n))));
  };
  drawControls();
  drawTypes();
  // юнит поменялся — пересчитать кнопки типов
  controls.addEventListener('click', e => { if (e.target.closest('.fchip')) setTimeout(drawTypes, 0); });
  draw(host, data);
}

/** Группа задачи по её статусу в юните: не начато / в работе / на ревью (колонка ревью юнита) / готово. */
function groupOf(data, t) {
  if (t.onTest) return 'review'; // сдал на тестирование, QA ещё не принял — «В ревью» с пометкой «На тесте»
  const u = data.units.find(x => x.id === t.unitId);
  const c = u && (u.columns.find(x => x.id === t.status) || u.columns[0]);
  if (!c) return 'todo';
  if (c.kind === 'done') return 'done';
  if (c.kind === 'todo') return 'todo';
  const review = ((S.units.find(x => x.id === t.unitId) || {}).settings || {}).review || {};
  return review.column && review.column === t.status ? 'review' : 'progress';
}

/** Колонка доски для задачи: моё положение, если оно в той же группе, иначе — обязательная колонка группы. */
function placeOf(data, cols, t) {
  const g = groupOf(data, t);
  const p = data.placement[t.id];
  const own = p && cols.find(c => c.id === p.stage);
  if (own && own.group === g) return { col: own, order: p.order };
  return { col: cols.find(c => c.fixed && c.group === g), order: p ? p.order : t.order };
}

function draw(page, data) {
  sortables.forEach(s => s.destroy());
  sortables = [];
  const cols = allColumns(myCustom());
  const unitById = id => data.units.find(u => u.id === id);
  const q = mbQuery.trim().toLowerCase();
  const aso = isAso();
  const items = data.tasks.filter(t => (!aso || inAsoView(t)) && (!mbUnit || t.unitId === mbUnit) && (!mbType || typeOf(t) === mbType) && (!q || t.title.toLowerCase().includes(q))).map(t => ({ t, ...placeOf(data, cols, t) }));

  // карточка — та же, что на досках юнитов (taskCard), со своим окружением: задачи здесь из разных юнитов
  const env = {
    key: t => { const u = unitById(t.unitId); return u && t.num ? u.key + '-' + t.num : ''; },
    builtins: { department: {}, assignee: { hidden: true }, dueDate: {} }, // исполнитель тут — я сам
    fields: data.fields || [], missing: () => [], byId: () => null, kids: () => [],
    done: t => groupOf(data, t) === 'done' && !t.onTest,
    open: t => peekTask(t.unitId, t.id), redraw: () => draw(page, data),
    cls: t => ' my-card' + (t.onTest ? ' on-test' : ''),
    hint: t => (t.onTest ? 'Отдано на тестирование — QA ещё не принял. Вернёт с багом — задача снова у вас в работе' : null),
    extra: t => {
      const qa = t.onTest && personById(t.onTest.qaId);
      // отправил на ревью сам — можно забрать обратно (что-то забыл)
      const recall = t.reviewFrom === S.meId && groupOf(data, t) === 'review' && h('button', {
        class: 'btn ghost sm my-recall', title: 'Забрать из ревью — вернуть себе в работу',
        onclick: e => { e.stopPropagation(); send('recallReview', { id: t.id }).then(() => { toast('Задача снова у вас'); renderMyBoard(); }).catch(showErr); },
      }, icon('back', 13), 'Забрать');
      return [
        (t.onTest || recall) && h('div', { class: 'card-foot my-extra' },
          t.onTest && h('span', { class: 'my-ontest' }, icon('eye', 13), qa ? 'На тесте у ' + nameFrom(qa.name) : 'На тесте'),
          h('span', { class: 'spacer' }), recall),
        // я ревьюер — решение прямо на карточке
        t.assigneeId === S.meId && t.reviewFrom && t.reviewFrom !== S.meId && groupOf(data, t) === 'review' && h('div', { class: 'my-review' }, reviewButtons(t, () => renderMyBoard())),
      ];
    },
  };
  const card = ({ t }) => taskCard(t, false, env);
  // в колонке — сначала выше приоритет, без приоритета — ниже; внутри одного приоритета — мой порядок
  const rank = rankOf(data);

  const columnEls = cols.map(c => {
    const mine = items.filter(i => i.col.id === c.id).sort((a, b) => rank(b.t) - rank(a.t) || a.order - b.order);
    // «Готово» при скрытых готовых: сколько их и кнопка «Показать» (их не грузили, чтобы доска открывалась быстрее)
    const hiddenDone = c.fixed && c.group === 'done' ? data.doneHidden || 0 : 0;
    const list = h('div', { class: 'col-list', dataset: { stage: c.id } }, mine.map(card),
      !mine.length && (hiddenDone
        ? h('div', { class: 'mb-done-hidden' },
          h('b', null, hiddenDone + ' ' + plural(hiddenDone, ['готовая задача', 'готовые задачи', 'готовых задач'])),
          h('span', { class: 'muted' }, 'Скрыты, чтобы доска открывалась быстрее'),
          data.onShowDone && h('button', { class: 'btn sm', type: 'button', onclick: () => data.onShowDone() }, icon('eye', 14), 'Показать'))
        : h('div', { class: 'col-empty' }, c.group === 'review' && c.fixed ? 'Перетащите сюда — уйдёт на ревью' : 'Пусто')));
    sortables.push(Sortable.create(list, {
      group: 'myboard', animation: 150, draggable: '.card:not(.on-test)', ghostClass: 'sortable-ghost', fallbackClass: 'sortable-drag', forceFallback: true, fallbackTolerance: 4,
      // встать можно только среди задач своего приоритета — иначе после броска карточка отскочила бы на место
      onMove: e => fitsPriority(data, e.dragged, e.related, e.willInsertAfter),
      onEnd: evt => {
        // «Пусто» — не карточка: убираем сразу, иначе брошенная карта на миг встаёт под надпись и прыгает при перерисовке
        const ph = evt.to.querySelector(':scope > .col-empty');
        if (ph && evt.to.querySelector('.my-card')) ph.remove();
        onMove(evt, data, cols, page);
      },
    }));
    const color = c.color || FIXED.find(f => f.group === c.group).color;
    return h('section', { class: 'col' + (c.fixed ? ' fixed' : ' own'), dataset: { group: c.group }, style: { '--cc': color } },
      h('div', { class: 'col-head' }, c.fixed ? statusIcon(c.group, 16) : statusDot(color, 9),
        h('span', { class: 'col-name', title: c.fixed ? 'Обязательная колонка — по ней меняется статус в юните' : 'Ваша колонка · считается как «' + FIXED.find(f => f.group === c.group).name + '»' }, c.name),
        h('span', { class: 'col-count', title: hiddenDone ? 'Готовые скрыты — «Показывать готовые»' : '' }, mine.length + hiddenDone)),
      list);
  });

  fill(page,
    data.tasks.length ? null : h('p', { class: 'hint my-empty' }, 'На вас пока нет задач. Когда вас назначат исполнителем, они появятся здесь.'),
    h('div', { class: 'board my-board' }, columnEls));
  // колонок больше экрана: первая незакрытая задача не должна остаться за краем; страницу по вертикали не трогаем
  const first = page.querySelector('.col:not([data-group="done"]) .my-card') || page.querySelector('.my-card');
  const board = page.querySelector('.my-board');
  if (first && board) {
    const col = first.closest('.col').getBoundingClientRect(), box = board.getBoundingClientRect();
    if (col.right > box.right || col.left < box.left) board.scrollLeft += col.left - box.left - parseFloat(getComputedStyle(board).paddingLeft || 0);
  }
}

/** Ранг приоритета задачи для сортировки колонки: выше — раньше, без приоритета — −1. */
function rankOf(data) {
  const pf = (data.fields || []).find(f => f.role === 'priority' && f.type === 'select');
  return t => { const p = priorityOf(t, pf); return p ? p.rank : -1; };
}

/** Можно ли поставить карточку в это место: сверху — не ниже приоритетом, снизу — не выше. */
function fitsPriority(data, dragged, related, after) {
  if (!related || !related.classList.contains('card')) return true;
  const rank = rankOf(data);
  const rk = el => { const t = data.tasks.find(z => z.id === el.dataset.id); return t ? rank(t) : -1; };
  const sib = (el, next) => { let x = el; do x = next ? x.nextElementSibling : x.previousElementSibling; while (x && (x === dragged || !x.classList.contains('card'))); return x; };
  const r = rk(dragged);
  const prev = after ? related : sib(related, false);
  const next = after ? sib(related, true) : related;
  return (!prev || rk(prev) >= r) && (!next || rk(next) <= r);
}

/** Перенос: запоминаем колонку; если группа другая — меняем статус задачи в юните (не вышло — возвращаем). */
async function onMove(evt, data, cols, page) {
  if (evt.from === evt.to && evt.oldIndex === evt.newIndex) return;
  const id = evt.item.dataset.id;
  const t = data.tasks.find(x => x.id === id);
  const col = cols.find(c => c.id === evt.to.dataset.stage);
  if (!t || !col) return;
  // порядок — только среди соседей того же приоритета: выше и ниже стоят задачи с другим приоритетом
  const rank = rankOf(data);
  const byId = x => data.tasks.find(z => z.id === x);
  const ids = [...evt.to.querySelectorAll('.card')].map(c => c.dataset.id).filter(x => x === id || (byId(x) && rank(byId(x)) === rank(t)));
  const i = ids.indexOf(id);
  const ord = x => { const y = data.tasks.find(z => z.id === x); return y && (data.placement[x] ? data.placement[x].order : y.order); };
  const order = between(ord(ids[i - 1]), ord(ids[i + 1]));
  const before = data.placement[id];
  data.placement[id] = { stage: col.id, order };
  try {
    if (col.group !== groupOf(data, t)) {
      const target = statusFor(data.units.find(x => x.id === t.unitId), col.group);
      if (target) Object.assign(t, await send('updateTask', { id: t.id, patch: { status: target } }));
    }
    await send('setMyBoardItem', { personId: S.meId, taskId: id, stage: col.id, order });
  } catch (e) {
    if (before) data.placement[id] = before; else delete data.placement[id];
    showErr(e);
  }
  // на ревью задача уходит ревьюеру — с моей доски она исчезнет при следующей загрузке
  setTimeout(() => draw(page, data), 0);
}

/** Колонка юнита для группы: Review — колонка ревью юнита (нет — первая рабочая), остальные — первая такого типа. */
function statusFor(u, group) {
  if (!u) return '';
  const review = ((S.units.find(x => x.id === u.id) || {}).settings || {}).review || {};
  if (group === 'review') return review.column || (u.columns.find(x => x.kind === 'progress') || {}).id || '';
  const c = u.columns.find(x => x.kind === group && x.id !== review.column) || u.columns.find(x => x.kind === group);
  return c ? c.id : '';
}

/**
 * Колонки доски: обязательные — на месте (не убрать, не переименовать), свои — между ними: название, цвет,
 * перетаскивание за ручку (своя колонка считается той обязательной, под которой стоит). «Как у команды» — шаблон команды.
 */
export function editColumns(onDone) {
  let custom = myCustom().map(c => ({ ...c }));
  const tpl = teamTemplate();
  const list = h('div', { class: 'col-edit-list' });
  let sortable = null;
  const draw = () => {
    const rows = allColumns(custom);
    fill(list, rows.map(c => c.fixed
      ? h('div', { class: 'col-edit-row mb-row locked', dataset: { id: c.id } },
        h('span', { class: 'drag-off', title: 'Обязательная колонка' }, icon('lock', 14)),
        h('span', { class: 'swatch', style: { background: c.color } }),
        h('b', { class: 'mb-name' }, c.name),
        h('span', { class: 'muted mb-note' }, 'обязательная · меняет статус в юните'))
      : h('div', { class: 'col-edit-row mb-row', dataset: { id: c.id } },
        h('span', { class: 'drag', title: 'Перетащите, чтобы изменить место' }, icon('grip', 16)),
        h('button', {
          class: 'swatch', title: 'Цвет', style: { background: c.color || FIXED.find(f => f.group === c.group).color },
          onclick: e => { e.stopPropagation(); menu(e.currentTarget, [h('div', { class: 'colors menu-colors' }, PALETTE.map(p => h('button', { class: 'swatch' + (c.color === p ? ' on' : ''), style: { background: p }, onclick: () => { custom.find(x => x.id === c.id).color = p; closeMenu(); draw(); } })))]); },
        }),
        h('input', { class: 'inp', value: c.name, maxlength: 40, placeholder: 'Название', 'aria-label': 'Название колонки', oninput: e => { custom.find(x => x.id === c.id).name = e.target.value; } }),
        h('button', { class: 'icon-btn sm', title: 'Убрать колонку (задачи встанут в обязательную)', onclick: () => { custom = custom.filter(x => x.id !== c.id); draw(); } }, icon('x', 14)))));
    if (sortable) sortable.destroy();
    sortable = Sortable.create(list, {
      handle: '.drag', filter: '.locked', preventOnFilter: false, animation: 150, ghostClass: 'sortable-ghost', forceFallback: true, fallbackTolerance: 4,
      // выше первой обязательной колонки ставить нельзя
      onMove: evt => !(evt.related && evt.related.dataset.id === 'c_todo' && !evt.willInsertAfter),
      onEnd: () => {
        // группа своей колонки — обязательная, под которой она оказалась
        let g = 'todo';
        const next = [];
        for (const el of list.children) {
          const f = FIXED.find(x => x.id === el.dataset.id);
          if (f) { g = f.group; continue; }
          const c = custom.find(x => x.id === el.dataset.id);
          if (c) next.push({ ...c, group: g });
        }
        custom = next;
        draw();
      },
    });
  };
  draw();
  const add = () => {
    custom.push({ id: 's' + Date.now().toString(36), name: '', group: 'progress', color: '' });
    draw();
    const ins = list.querySelectorAll('input.inp');
    const last = [...ins].find(x => !x.value);
    if (last) last.focus();
  };
  modal({
    title: 'Колонки моей доски', wide: true,
    cls: 'dlg dlg-p',
    body: [
      h('p', { class: 'hint' }, '«К выполнению», «В работе», «В ревью» и «Готово» — у всех одни: по ним меняется статус задачи в юните. Свои колонки ставьте между ними — их видите только вы.'),
      list,
      h('button', { class: 'btn sm', onclick: add }, icon('plus', 13), 'Своя колонка'),
    ],
    footLeft: tpl && h('button', { class: 'btn ghost sm', onclick: async () => {
      if (!(await confirmDlg('Вернуть колонки как у команды «' + tpl.name + '»?', { ok: 'Вернуть' }))) return;
      custom = fromStages(tpl.boardTemplate);
      draw();
    } }, 'Как у команды'),
    actions: [
      { label: 'Отмена' },
      { label: 'Сохранить', primary: true, action: async close => {
        await savePrefs(custom.map(c => ({ ...c, name: c.name.trim() || 'Колонка' })));
        close();
        onDone();
      } },
    ],
  });
}

async function savePrefs(custom) {
  const p = me();
  const myBoard = { custom };
  p.prefs = { ...(p.prefs || {}), myBoard };
  await send('setMyPrefs', { personId: p.id, prefs: { myBoard } });
}
