import { S, LS, todayStr, appStatusById, me, priorityOf, taskById, personById, missingNext, taskKey, isEmpty, optById, dueInfo, fmtDate, fmtDateTime, relTime, addDays, unitById, safeUrl, visibleLinkFields, plural, appById, isSuper, ceoDefault, KIND_COLORS, whoName, colById, colColor, taskDone, isStaff, canEditTask, inMyZone, fmtValue, activeFields, deptById } from '../state.js';
import { $, h, icon, avatar, autosize, field, linkify, menu, modal, confirmDlg, toast, showErr, statusDot, statusIcon, fill, prioMark, prioSelect } from '../ui.js';
import { call, send } from '../api.js';
import { navigate, rerender } from '../router.js';
import { renderTasks, patchTask, reloadBoard, loadBoard, canRecall, recallReview } from './board.js';
import { addMemberDialog } from './people.js';
import { openCreateUnit } from './units.js';
import { activityText } from './feed.js';
import { readNote } from './home.js';
import { releaseBlock, releaseHidden } from './release.js';
import { devFormBlock } from './devquiz.js';
import { brandIcon, brandOf } from './brand.js';
import { isWatched, toggleWatch, canWatch } from './watch.js';
import { reviewButtons } from './review.js';
import { clTemplates, templateSelect, openTemplatesEditor } from './cltemplates.js';
import { attachMentions } from './mention.js';
import { shotsStrip } from './shots.js';
import { STICKERS, stickerOf, stickerText, stickersFor } from '../stickers.js';
import { stageName, isRejectTitle, parseTitle } from '../naming.js';
import { stageOptions } from '../stages.js';

/* ================= Панель задачи ================= */

export function closePanel() {
  S.panelTaskId = null;
  S.peek = false;
  fill($('#panel-root'));
}

export function closeTask() {
  if (S.peek) {
    // Карточка была открыта поверх страницы: закрываем; страницу под ней обновляем, только если задачу меняли
    const t = taskById(S.panelTaskId);
    const changed = !t || t.updatedAt !== S.peekStamp;
    closePanel();
    if (changed) rerender();
    return;
  }
  // закрыли — остаёмся там же, где открыли: доска юнита или доска команды
  if (S.board) navigate({ unit: S.board.unit.id, mode: S.route.mode === 'settings' ? 'board' : S.route.mode, ...(S.route.team ? { team: S.route.team } : {}) });
}

/** Открыть задачу поверх текущей страницы (главная, панель админа, мои задачи). На доске этого юнита — как обычно. */
export async function peekTask(unitId, taskId) {
  // на доске, в списке и таймлайне юнита карточка — в адресе; на обзоре и вкладке приложений — поверх страницы
  if (S.route.unit === unitId && ['board', 'list', 'timeline', 'settings', 'cycle'].includes(S.route.mode)) {
    return navigate({ unit: unitId, mode: S.route.mode === 'settings' ? 'board' : S.route.mode, task: taskId });
  }
  try {
    // доска этого юнита уже есть — берём её; нет — грузим только эту задачу (вся доска юнита — секунды)
    if (!S.board || S.board.unit.id !== unitId || ((S.board.partial || S.board.lite) && !taskById(taskId))) await loadBoard(unitId, taskId, { only: true });
  } catch (e) {
    return showErr(e);
  }
  S.peek = true;
  S.peekStamp = (taskById(taskId) || {}).updatedAt;
  openTask(taskId);
}

/** Где открывается карточка задачи: справа (по умолчанию) или по центру. Запоминается в браузере. */
const cardCenter = () => LS.get('cardMode', 'side') === 'center';

export function openTask(id, again = false) {
  const t = taskById(id);
  // задачи нет на доске: может быть в архиве (он грузится отдельно) — дозагрузить один раз
  if (!t && !again && S.board) {
    const partial = !!(S.board.partial || S.board.lite);
    loadBoard(S.board.unit.id, id, { only: partial }).then(() => { if (!partial && S.route.unit === S.board.unit.id) renderTasks(); openTask(id, true); }).catch(showErr);
    return;
  }
  if (!t) {
    toast('Задача не найдена — возможно, её удалили или перенесли', { type: 'error' });
    return closeTask();
  }
  S.panelTaskId = id;
  readNote(id);
  fill($('#panel-root'),
    h('div', { class: 'panel-backdrop' + (cardCenter() ? ' center' : ''), onclick: closeTask }),
    buildPanel(t));
}

/** soft — обновить только служебную информацию, не трогая поля ввода (чтобы не сбить фокус). */
export function refreshPanel(t, { soft = false } = {}) {
  if (S.panelTaskId !== t.id) return;
  if (soft) {
    const meta = $('#task-meta');
    if (meta) fill(meta, ...metaLines(t));
    return;
  }
  openTask(t.id);
}

/** Перерисовать открытую карточку, если она есть (пришли люди лида после старта из копии). */
export function refreshOpenPanel() {
  const t = S.panelTaskId && S.board && (S.board.tasks || []).find(x => x.id === S.panelTaskId);
  // человек что-то печатает в карточке — не перерисовываем (сотрёт ввод); кнопки обновятся при следующем открытии
  const a = document.activeElement;
  const typing = !!a && !!a.closest && !!a.closest('.panel') && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
  if (!t || t.assigneeId !== S.meId || typing) return;
  const body = document.querySelector('.panel-body');
  const top = body ? body.scrollTop : 0;
  refreshPanel(t);
  const nb = document.querySelector('.panel-body');
  if (nb) nb.scrollTop = top;
}

function buildPanel(t) {
  const u = S.board.unit;
  const B = u.settings.builtins;

  const staff = isStaff();
  const editable = canEditTask(t);

  const title = autosize(h('textarea', {
    class: 'title-inp', rows: 1, value: t.title, maxlength: 500, 'aria-label': B.title.label, readonly: !staff,
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
    onchange: e => {
      const v = e.target.value.trim();
      if (!v) { e.target.value = t.title; return; }
      patchTask(t, { title: v });
    },
  }));

  // тема запроса — в названии «App - [Update #3: тема]»; у запроса её правят CEO/PM отдельным полем (названия запроса и этапов обновятся)
  const topicEl = (t.kind === 'request' && staff)
    ? h('input', { class: 'topic-inp', value: t.topic || '', maxlength: 500, placeholder: 'Тема: что делаем в этом запросе', 'aria-label': 'Тема',
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
      onchange: e => { const v = e.target.value.trim(); if (v !== (t.topic || '')) patchTask(t, { topic: v }); } })
    : null; // у этапа тема — в названии

  // карточка релиза: блоки по настройке RM («Настроить карточку релиза»)
  const relHide = id => t.step === 'release' && releaseHidden().includes(id);
  const main = h('div', { class: 'panel-main' },
    title,
    topicEl,
    // задача закрыта (D03, состояние 6): когда и кто принял
    taskDone(t) && t.doneAt && h('div', { class: 'done-bar' }, icon('check', 14),
      ['Готово ' + fmtDate(String(t.doneAt).slice(0, 10)), personById(t.reviewerId) && 'аппрув: ' + personById(t.reviewerId).name].filter(Boolean).join(' · ')),
    // я — ревьюер этой задачи: решение явными кнопками
    t.reviewFrom && t.reviewFrom !== S.meId && t.assigneeId === S.meId && t.status === ((unitById(t.unitId) || u).settings.review || {}).column
      ? h('div', { class: 'review-bar' }, icon('eye', 15),
        h('span', null, 'На ревью от ', h('b', null, (personById(t.reviewFrom) || {}).name || 'автора')),
        h('span', { class: 'spacer' }),
        reviewButtons(t, res => { Object.assign(t, res); if (S.board && S.board.unit.id === t.unitId) renderTasks(); refreshPanel(t); }))
      : canRecall(t)
      ? h('div', { class: 'readonly-note recall' }, icon('eye', 14),
        h('span', null, 'На ревью у ' + ((personById(t.assigneeId) || {}).name || 'ревьюера') + '. Что-то забыли?'),
        h('button', { class: 'btn sm', onclick: () => recallReview(t) }, icon('back', 13), 'Забрать из ревью'))
      : !editable && h('div', { class: 'readonly-note' }, icon('alert', 14), 'Только просмотр: менять можно свои задачи'),
    // тестирование: рабочее место QA и разработчика — баг-репорты (написать здесь же и вернуть в разработку) и их список
    (t.step === 'qa' || (t.bugs || []).length > 0) && bugsWork(t, u),
    t.kind === 'request' && isRejectTitle(t.title) && shotsStrip(t.id, '', 'Скриншоты реджекта'),
    // разработка без код-ревью: исполнитель сразу отдаёт на тестирование (этап «готово» → QA получает «можно начинать»)
    t.step === 'ios' && !taskDone(t) && t.assigneeId === S.meId && h('div', { class: 'qa-bar dev-bar' }, icon('send', 15),
      h('span', null, (t.bugs || []).some(b => !b.closedAt && !b.fixedAt) ? 'Исправили баги?' : 'Готово?'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary sm', onclick: () => {
        const done = (u.settings.columns.find(c => c.kind === 'done') || {}).id;
        if (done) patchTask(t, { status: done }).then(() => { toast('Отдано на тестирование'); refreshPanel(t); }).catch(() => {});
      } }, 'Отдать на тестирование')),
    // аккаунт в сторе: разработчик оставляет заявку RM (с комментарием); дальше видно, где она и ссылка на док
    ['ios', 'integr'].includes(t.step) && t.parentId && (t.assigneeId === S.meId || editable) && accountRequestBlock(t),
    // бэкенд: разработчик пишет, что нужно, — задача тому, кто ведёт запрос (PM); ниже — его запросы и их состояние
    ['ios', 'integr'].includes(t.step) && t.parentId && (t.assigneeId === S.meId || editable) && backendRequestBlock(t),
    // опросник — у этапа iOS (по умолчанию) или у интеграции, если PM так решил (dev_form.need)
    ((t.step === 'ios' && (t.devForm || {}).need !== false) || (t.step === 'integr' && (t.devForm || {}).need === true)) && devFormBlock(t, t.assigneeId === S.meId || isStaff()),
    t.step === 'release' && t.assigneeId && releaseBlock(t, () => reloadBoard().catch(() => {})),
    // цепочка родителей — в крошках шапки, здесь только подзадачи
    t.kind === 'request' || t.kind === 'stage' ? [flowBlock(t), t.kind === 'stage' && treeBlock(t, { noParents: true })] : treeBlock(t, { noParents: true }),
    !B.description.hidden && !relHide('description') && descriptionBlock(t, B.description.label, editable),
    !relHide('spec') && specBlock(t, editable),
    !relHide('tasklinks') && linksBlock(t, editable),
    !relHide('checklist') && checklistBlock(t, editable),
    discussionBlock(t, editable));

  const head = h('div', { class: 'panel-head' },
    h('div', { class: 'crumbs' },
      h('button', { class: 'unit-link', title: 'Открыть доску юнита', onclick: openUnitBoard }, h('span', { class: 'unit-dot', style: { background: u.color, margin: 0 } }), u.name),
      h('span', null, '/'),
      // приложение — первое звено (родитель запроса); клик — страница приложения
      appOfTask(t) && [h('button', { class: 'unit-link crumb-task', title: 'Открыть приложение', onclick: () => navigate({ view: 'app', id: appOfTask(t).id }) },
        appMark(appOfTask(t), 'crumb-app-ic'), h('span', { class: 'crumb-label' }, appOfTask(t).name)), h('span', null, '/')],
      t.parentId && crumbChain(t),
      h('span', { class: 'key-badge', title: t.num === 0 ? 'Этап в плане: карточка появится на досках, когда закроют предыдущие' : null }, taskKey(t) || 'в плане'),
      t.archived && h('span', { class: 'badge' }, 'в архиве')),
    h('span', { class: 'spacer' }),
    h('button', { class: 'icon-btn', title: 'Действия', 'aria-haspopup': 'menu', onclick: e => { e.stopPropagation(); panelMenu(e.currentTarget, t, staff); } }, icon('more', 18)),
    h('button', { class: 'icon-btn', title: 'Закрыть (Esc)', onclick: closeTask }, icon('x', 18)));

  return h('aside', { class: 'panel' + (cardCenter() ? ' center' : ''), role: 'dialog', 'aria-label': taskKey(t) },
    head,
    h('div', { class: 'panel-body' }, main, sideBlock(t, { staff, editable })));
}

/** Связи задачи: откуда она (цепочка родителей) и подзадачи с прогрессом. Пусто — блока нет. */
/** Дерево задачи (родители и потомки) — один запрос на открытие карточки: им пользуются крошки, блок родителя и подзадачи. */
const treeReq = new Map();
function taskTree(id) {
  if (!treeReq.has(id)) {
    const p = call('getTaskTree', { id });
    treeReq.set(id, p);
    p.catch(() => {}).finally(() => setTimeout(() => treeReq.delete(id), 3000));
  }
  return treeReq.get(id);
}
/** Короткая подпись задачи в цепочке (приложение — отдельным звеном перед ней): запрос — «Update #3», этап — отдел («Design»), остальное — название. */
const chainLabel = a => (a.kind === 'stage' ? stageName(a.title) : a.kind === 'request' && parseTitle(a.title) ? parseTitle(a.title).type : a.title);

/**
 * Хлебные крошки шапки: «Юнит / запрос / этап / KEY» — каждое звено открывает свою карточку поверх страницы,
 * так из подзадачи можно вернуться к этапу и к запросу. Сначала — родитель с доски, следом — вся цепочка.
 */
function crumbChain(t) {
  const box = h('span', { class: 'crumb-chain' });
  const paint = list => fill(box, list.map(a => [
    h('button', { class: 'unit-link crumb-task', title: a.title, onclick: () => peekTask((a.unit || {}).id || t.unitId, a.id) },
      h('span', { class: 'crumb-label' }, chainLabel(a))),
    h('span', null, '/')]));
  if (t.parent) paint([t.parent]);
  taskTree(t.id).then(tree => { if (S.panelTaskId === t.id) paint(tree.ancestors || []); }).catch(() => {});
  return box;
}

/** Правая колонка: родительская задача — статус, название, исполнитель; клик открывает её. */
/** Приложение задачи: своё или родителя (этап, подзадача). */
const appOfTask = t => appById(t.appId || (t.parent && (t.parent.appId || t.parent.app_id)));

/** Правая колонка у запроса (у него родителя нет): приложение — иконка, название, статус; клик — страница приложения. */
function appParentBlock(t) {
  const a = appOfTask(t);
  if (!a) return null;
  const st = appStatusById(a.status);
  return h('div', { class: 'parent-block' }, h('div', { class: 'parent-label' }, 'Приложение'),
    h('button', { class: 'parent-card', title: 'Открыть приложение', onclick: () => navigate({ view: 'app', id: a.id }) },
      appMark(a, 'parent-app-ic'),
      h('span', { class: 'parent-main' }, h('b', { class: 'parent-title' }, a.name), st && h('small', { class: 'muted' }, st.name)),
      h('span', { class: 'parent-go' }, icon('chevron', 14))));
}

function parentBlock(t) {
  if (!t.parentId) return appParentBlock(t);
  const box = h('div', { class: 'parent-block' });
  const paint = a => {
    if (!a) return box.remove();
    const p = personById(a.assigneeId);
    fill(box, h('div', { class: 'parent-label' }, 'Родительская задача'),
      h('button', { class: 'parent-card', title: 'Открыть', onclick: () => peekTask((a.unit || {}).id || t.unitId, a.id) },
        h('span', { class: 'dot', style: { background: a.statusColor || KIND_COLORS[a.statusKind] || 'var(--muted)' } }),
        h('span', { class: 'parent-main' }, h('b', { class: 'parent-title' }, a.title),
          h('small', { class: 'muted' }, [a.key, a.statusName].filter(Boolean).join(' · '))),
        p && avatar(p, 'sm')));
  };
  if (t.parent) paint(t.parent);
  taskTree(t.id).then(tree => { if (S.panelTaskId === t.id) paint((tree.ancestors || []).slice(-1)[0]); }).catch(() => {});
  return box;
}

function treeBlock(t, { noParents = false } = {}) {
  const box = h('div', { class: 'tree-block' });
  const u = S.board.unit;
  const statusChip = n => h('span', { class: 'chip st-chip', style: { '--sc': n.statusColor || KIND_COLORS[n.statusKind] } }, n.statusName);
  const row = n => h('button', { class: 'tree-row', style: { '--depth': n.depth - 1 }, onclick: () => peekTask(n.unit.id, n.id) },
    h('span', { class: 'dot', style: { background: n.statusColor || KIND_COLORS[n.statusKind] } }),
    h('span', { class: 'tree-title' + (n.statusKind === 'done' ? ' done' : '') }, n.title),
    n.unit && n.unit.id !== u.id && h('span', { class: 'unit-chip' }, h('span', { class: 'unit-dot', style: { background: n.unit.color, margin: 0 } }), n.unit.name),
    statusChip(n),
    n.assigneeId && avatar(personById(n.assigneeId), 'sm'));
  async function load() {
    let tree;
    try { tree = await taskTree(t.id); } catch { return; }
    if (S.panelTaskId !== t.id) return;
    const tasks = tree.descendants.filter(n => !n.archived);
    const done = tasks.filter(n => n.statusKind === 'done').length;
    fill(box,
      !noParents && tree.ancestors.length > 0 && h('div', { class: 'tree-up' }, icon('tree', 13),
        tree.ancestors.map((a, i) => [i > 0 && h('span', { class: 'muted' }, '›'),
          h('button', { class: 'link-btn', title: a.unit ? a.unit.name : '', onclick: () => peekTask(a.unit.id, a.id) }, a.title)])),
      tasks.length > 0 && h('div', { class: 'tree-head' },
        h('span', { class: 'sub-title', style: { margin: 0 } }, 'Подзадачи'),
        h('span', { class: 'muted' }, `${done} из ${tasks.length} готово`)),
      tasks.length > 0 && h('div', { class: 'progress tree-progress' }, h('div', { style: { width: Math.round(done / tasks.length * 100) + '%' } })),
      tasks.length > 0 && h('div', { class: 'tree-group' }, tasks.map(row)));
  }
  load();
  return box;
}

/** Этапы запроса, уже открывавшегося в этой сессии: при повторном открытии рисуем сразу, потом тихо обновляем. */
const treeCache = new Map();
/** Заготовка блока этапов, пока они грузятся: шапка и строки той же высоты — карточка не прыгает. */
const flowSkeleton = () => h('div', { class: 'fb-skel', role: 'status', 'aria-label': 'Загружаем этапы' },
  h('div', { class: 'fb-skel-head' }, h('i', { class: 'fb-skel-ic' }), h('i', { class: 'fb-skel-title' }), h('i', { class: 'fb-skel-bar' })),
  [72, 58, 64, 34].map(w => h('div', { class: 'fb-skel-row' }, h('i', { class: 'fb-skel-dot' }), h('i', { style: { width: w + '%' } }))),
  h('div', { class: 'fb-skel-edit' }, h('i')));

/** Иконка приложения: из App Store, иначе буква на его цвете. */
const appMark = (a, cls) => (a.iconUrl
  ? h('img', { class: cls + ' app-img', src: a.iconUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
  : h('span', { class: cls, style: { background: a.color || 'var(--muted)' }, 'aria-hidden': 'true' }, a.name.slice(0, 1).toUpperCase()));
/** Заголовок запроса с приложением: «Screen Mirroring v2 · Фикс анимации»; если имя уже в заголовке (New App: …) — как есть. */
const withApp = (title, a) => (a && !String(title || '').toLowerCase().includes(a.name.toLowerCase()) ? `${a.name} · ${title}` : title);

/**
 * Tasks 2.0: запрос CEO — приложение, этапы флоу (состояние, блокировки), «Разложить по флоу»;
 * этап — к какому запросу относится, чего ждёт, у релиза — «Передать в релиз» (когда всё закрыто).
 */
function flowBlock(t) {
  const box = h('div', { class: 'tree-block flow-block' });
  const treeId = t.kind === 'stage' && t.parentId ? t.parentId : t.id;
  if (!treeCache.has(treeId)) fill(box, flowSkeleton());
  const app = appById(t.appId);
  const manage = isSuper() || (isStaff() && (S.board.members || []).some(m => m.personId === S.meId)); // CEO или PM юнита
  const reload = () => { load(); reloadBoard().catch(() => {}); };
  const stateOf = (n, all) => {
    if (n.statusKind === 'done') return 'done';
    const blocked = (n.dependsOn || []).some(id => { const d = all.find(x => x.id === id); return d && d.statusKind !== 'done'; });
    return blocked ? 'blocked' : n.statusKind === 'todo' ? 'todo' : 'progress';
  };
  const LABEL = { done: 'готово', progress: 'в работе', blocked: 'ждёт предыдущих', todo: 'не начато' };
  let autoOpened = false; // список уже раскрывали сами под «Передать в релиз»
  let expanded = false; // как в макете: три этапа вокруг текущего, остальные — «Ещё N этапа · Показать»
  const stageRow = (n, all) => {
    const st = stateOf(n, all);
    const releaseReady = n.step === 'release' && !n.assigneeId && st !== 'blocked' && st !== 'done';
    return h('div', { class: 'rq-stage st-' + st + (n.id === t.id ? ' current' : '') },
      h('span', { class: 'rq-ic', title: LABEL[st] }, statusIcon(st === 'blocked' ? 'todo' : st, 16)),
      h('button', { class: 'link-btn rq-stitle', onclick: () => peekTask(n.unit.id, n.id) }, stageName(n.title)),
      // у релиза с кнопкой «Передать в релиз» подписи нет — кнопка и так говорит, иначе название сжимается до буквы
      !(releaseReady && manage) && h('span', { class: 'muted rq-state' }, st === 'blocked' && n.planned ? 'в плане' : LABEL[st]), // «в плане» — карточки на досках ещё нет
      releaseReady && manage
        ? h('button', { class: 'btn primary sm', onclick: () => import('./apps.js').then(m => m.sendRelease(n.id)).then(reload) }, icon('rocket', 13), 'Передать в релиз')
        : n.assigneeId ? avatar(personById(n.assigneeId), 'sm') : h('span', { class: 'muted rq-who' }, n.step === 'release' ? 'RM' : '—'));
  };
  async function load() {
    // запрос может быть не виден (лиду, сотруднику) — тогда блока нет совсем, без пустой карточки
    let tree;
    try { tree = await call('getTaskTree', { id: treeId }); } catch { box.remove(); return; }
    treeCache.set(treeId, tree);
    if (S.panelTaskId !== t.id) return;
    draw(tree);
  }
  function draw(tree) {
    const req = tree.task;
    const stages = tree.descendants.filter(n => n.depth === 1 && n.kind === 'stage' && !n.archived);
    const done = stages.filter(n => stateOf(n, stages) === 'done').length;
    const me = stages.find(n => n.id === t.id);
    const waits = me && stateOf(me, stages) === 'blocked'
      ? stages.filter(n => (me.dependsOn || []).includes(n.id) && stateOf(n, stages) !== 'done').map(n => stageName(n.title)) : [];
    if (t.step === 'release' && app) {
      // карточка релиза: запрос — одной строкой (приложение, запрос, прогресс), как в макете
      return fill(box, h('div', { class: 'flow-compact' },
        appMark(app, 'uc-icon'),
        h('span', { class: 'fc-names' }, h('b', null, app.name), h('small', { class: 'muted' }, (parseTitle(req.title) || {}).type || req.title.replace(/^New App:\s*/, ''))),
        h('span', { class: 'progress' }, h('div', { style: { width: Math.round(done / Math.max(1, stages.length) * 100) + '%' } })),
        h('span', { class: 'fc-count' }, `${done} из ${stages.length}`)),
        // что держит релиз: незакрытые этапы (кроме самого релиза)
        (() => {
          const wait = stages.filter(n => n.step !== 'release' && stateOf(n, stages) !== 'done');
          return wait.length > 0 && h('div', { class: 'fb-wait rl-waits' }, icon('lock', 14), h('span', null, 'Ждём: ',
            wait.map((n, i) => [i > 0 && ', ', h('button', { class: 'link-btn', onclick: () => peekTask(n.unit.id, n.id) }, stageName(n.title))])));
        })());
    }
    // макет 15: шапка — значок приложения, запрос (клик — открыть), полоска прогресса и «N из M»;
    // этап ждёт предыдущих (макет 57) — жёлтая плашка с замком «Сначала закройте …»
    const pct = stages.length ? Math.round(done / stages.length * 100) : 0;
    fill(box,
      h('div', { class: 'fb-head' },
        // приложение видно сразу: его иконка и имя в заголовке (у апдейтов и реджектов имени в названии запроса нет)
        app ? appMark(app, 'fb-ic') : h('span', { class: 'fb-ic' }, icon('tree', 16)),
        t.kind === 'stage'
          ? h('button', { class: 'fb-title link-btn', title: 'Открыть запрос', onclick: () => peekTask(req.unit.id, req.id) }, withApp(req.title, app))
          : h('span', { class: 'fb-title' }, withApp(req.title, app)),
        stages.length > 0 && h('span', { class: 'fb-bar' }, h('span', { style: { width: pct + '%' } })),
        stages.length > 0 && h('span', { class: 'fb-count' }, `${done} из ${stages.length}`)),
      waits.length > 0 && h('div', { class: 'fb-wait' }, icon('lock', 14),
        h('span', null, 'Сначала закройте ', h('b', null, waits.join(', ')))),
      stages.length > 0 && h('div', { class: 'rq-stages' }, (() => {
        const cur = stages.findIndex(n => n.id === t.id);
        // релиз готов к передаче — список раскрыт, чтобы кнопка «Передать в релиз» не пряталась под «Ещё N этапов»
        const relReady = manage && stages.some(n => n.step === 'release' && !n.assigneeId && !['blocked', 'done'].includes(stateOf(n, stages)));
        // раскрываем под релиз один раз: после «Передать в релиз» список не прыгает, а «Свернуть» работает
        if (relReady && !autoOpened) { expanded = true; autoOpened = true; }
        const vis = expanded ? stages.length : Math.min(stages.length, Math.max(3, cur + 3));
        const hidden = stages.length - vis;
        return [stages.slice(0, vis).map(n => stageRow(n, stages)),
          (hidden > 0 || expanded) && stages.length > 3 && h('button', { class: 'rq-more', 'aria-expanded': String(expanded), onclick: () => { expanded = !expanded; draw(treeCache.get(treeId)); } },
            h('span', { class: 'rq-ic rq-more-chev' }, icon('chevron', 16)),
            h('span', { class: 'rq-stitle muted' }, expanded ? 'Свернуть' : `Ещё ${hidden} ${plural(hidden, ['этап', 'этапа', 'этапов'])}`),
            h('span', { class: 'muted rq-state' }, expanded ? '' : 'Показать'))];
      })()),
      // и из запроса, и из любого его этапа
      (t.kind === 'request' || t.kind === 'stage') && stages.length > 0 && manage && h('div', { class: 'rq-edit' },
        h('button', { class: 'btn ghost sm', 'aria-haspopup': 'menu', onclick: e => { e.stopPropagation(); editStages(e.currentTarget, stages, req); } }, icon('tree', 13), 'Изменить этапы')),
      t.kind === 'request' && !stages.length && h('div', { class: 'rq-empty' },
        h('span', { class: 'muted' }, manage ? 'Разложите задачу по этапам: дизайн → тексты → iOS и тестирование → релиз.' : 'PM ещё не разложил задачу по этапам.'),
        manage && h('button', { class: 'btn primary sm', onclick: () => import('./apps.js')
          .then(m => m.openDecomposeDialog({ id: t.id, unitId: t.unitId, type: t.requestType, title: t.title, dueDate: t.dueDate })).then(ok => ok && reload()) },
        icon('tree', 13), 'Разложить по флоу')));
  }
  // PM/CEO: добавить этап из флоу (например, «Интеграция», если решили по ходу) или убрать незакрытый
  async function editStages(anchor, stages, req) {
    const reqId = req.id, unitId = req.unit ? req.unit.id : t.unitId, type = req.requestType || t.requestType;
    let flows;
    try { flows = await call('getFlows', { unitId }); } catch (e) { return showErr(e); }
    // этапы своего флоу и New App (например, «Метаданные» в апдейт), плюс интеграция — без повторов по ключу и названию
    const add = stageOptions(flows, type, stages.map(n => ({ step: n.step, name: stageName(n.title) })));
    const del = stages.filter(n => n.step !== 'release' && n.statusKind !== 'done');
    const name = n => stageName(n.title);
    // кто заполняет опросник перед релизом: разработчик или лид на интеграции
    const integ = stages.find(n => n.step === 'integr');
    const formOnInteg = !!integ && (integ.devForm || {}).need === true;
    const setForm = step => send('setFormStep', { requestId: reqId, step }).then(() => { toast(step === 'integr' ? 'Опросник заполнит лид на интеграции' : 'Опросник заполнит разработчик'); reload(); }).catch(showErr);
    menu(anchor, [
      integ && { title: 'Опросник заполняет' },
      integ && { label: 'Разработчик (этап iOS)', icon: formOnInteg ? null : 'check', action: () => formOnInteg && setForm('ios') },
      integ && { label: 'Лид на интеграции', icon: formOnInteg ? 'check' : null, action: () => !formOnInteg && setForm('integr') },
      add.length > 0 && { title: 'Добавить этап' },
      ...add.map(x => ({ label: x.title, icon: 'plus', action: () => send('addStage', { requestId: reqId, key: x.key })
        .then(n => {
          const who = n && personById(n.assigneeId);
          toast(`Этап «${x.title}» добавлен · ${who ? who.name : 'без исполнителя'}`);
          reload();
        }).catch(showErr) })),
      del.length > 0 && { title: 'Убрать этап' },
      ...del.map(n => ({ label: name(n), icon: 'x', action: async () => {
        if (!(await confirmDlg('Этап и его подзадачи уйдут в архив и пропадут с досок исполнителей. Следующие этапы перестанут его ждать.', { title: `Убрать этап «${name(n)}»?`, ok: 'Убрать', danger: true }))) return;
        send('removeStage', { taskId: n.id }).then(() => {
          toast(`Этап «${name(n)}» убран`);
          // убрали открытый этап — его карточку закрываем, показываем запрос
          if (n.id === t.id) { reloadBoard().catch(() => {}); peekTask(unitId, reqId); } else reload();
        }).catch(showErr);
      } })),
      !add.length && !del.length && h('p', { class: 'muted', style: { padding: '4px 10px', margin: 0 } }, 'Менять нечего'),
    ], { align: 'left' });
  }
  if (treeCache.has(treeId)) draw(treeCache.get(treeId));
  load();
  return box;
}

/** Кому лид может отдать задачу зоны: себе и своим людям (выданным CEO/PM); коллег по позиции он не видит. */
function zonePeople() {
  return (S.board.members || []).map(m => personById(m.personId))
    .filter(p => p && p.active && (p.id === S.meId || (S.leadPeople || []).includes(p.id)))
    .map(p => p.id);
}

/** «Передать целиком» и «Раздать» у лида — только его люди. */
function handoverPeople() {
  return (S.board.members || []).map(m => personById(m.personId))
    .filter(p => p && p.active && p.id !== S.meId && (S.leadPeople || []).includes(p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/**
 * Баги (этап «Тестирование» и разработка с багами): QA пишет баг-репорт прямо здесь — текст и/или ссылка — и возвращает
 * в разработку (№N уходит в карточку разработчика); «Багов нет — принять» закрывает тестирование. Ниже — все репорты.
 */
function bugsWork(t, u) {
  const canQa = t.step === 'qa' && !taskDone(t) && (t.assigneeId === S.meId || isStaff());
  // баг отправлен и ещё не исправлен — разработка чинит, новый репорт писать рано
  const waitFix = (t.bugs || []).some(b => !b.fixedAt && !b.closedAt);
  const n = (t.bugs || []).length + 1;
  const box = h('div', { class: 'block bugs-work' });
  const ta = h('textarea', { class: 'inp bug-ta', rows: 3, maxlength: 5000, placeholder: 'Что сломано: шаги, что ожидали, что получили…' });
  const url = h('input', { class: 'inp', type: 'url', maxlength: 2000, placeholder: 'Ссылка на баг-репорт (необязательно)' });
  const send_ = h('button', { class: 'btn primary sm', onclick: async () => {
    if (!ta.value.trim() && !url.value.trim()) { ta.focus(); return; }
    send_.disabled = true;
    try {
      await send('qaReturn', { taskId: t.id, url: url.value.trim(), text: ta.value.trim() });
      toast(`Баг-репорт №${n} отправлен — разработка снова в работе`);
      if (S.board && S.board.unit.id === t.unitId) await reloadBoard().catch(() => {});
      refreshPanel(t);
    } catch (e) { send_.disabled = false; showErr(e); }
  } }, icon('back', 13), `Вернуть в разработку · №${n}`);
  const accept = h('button', { class: 'btn sm', title: 'Тестирование пройдено — этап в «Готово»', onclick: async () => {
    const done = (u.settings.columns.find(c => c.kind === 'done') || {}).id;
    if (!done) return;
    accept.disabled = true;
    try { await patchTask(t, { status: done }); toast('Тестирование принято'); refreshPanel(t); } catch (e) { accept.disabled = false; showErr(e); }
  } }, icon('check', 13), 'Багов нет — принять');
  return fill(box,
    bugsList(t, canQa),
    canQa && waitFix && h('div', { class: 'muted bug-empty' }, 'Разработка исправляет — когда сдаст, этап снова откроется для проверки'),
    canQa && !waitFix && h('div', { class: 'bug-compose' },
      h('div', { class: 'bug-compose-title' }, icon('alert', 14), `Новый баг-репорт №${n}`),
      ta, url,
      h('div', { class: 'bug-compose-actions' }, accept, h('span', { class: 'spacer' }), send_)));
}

/** Баг-репорты QA: №, дата, кто, ссылка; открыт — пока QA не принял тестирование. Новые — сверху. */
function bugsList(t, canQa) {
  const list = [...(t.bugs || [])].reverse();
  const open = list.filter(b => !b.closedAt && !b.fixedAt).length;
  // открыт → исправлен (разработчик сдал, QA проверяет) → закрыт (QA принял)
  const state = b => (b.closedAt ? 'closed' : b.fixedAt ? 'fixed' : 'open');
  const LABEL = { open: 'открыт', fixed: 'исправлен · на проверке', closed: 'закрыт' };
  return h('div', { class: 'bugs-block' },
    h('div', { class: 'block-title' }, 'Баги', open > 0 ? h('span', { class: 'bug-open-count' }, `открыто ${open}`) : list.length > 0 && h('span', { class: 'muted bug-all' }, `всего ${list.length}`)),
    !list.length && h('div', { class: 'muted bug-empty' }, canQa ? 'Баг-репортов пока нет. Нашли баг — опишите ниже и верните в разработку.' : 'Баг-репортов пока нет'),
    list.length > 0 && h('div', { class: 'bug-list' }, list.map(b => h('div', { class: 'bug-row ' + state(b) + (b.closedAt ? ' closed' : '') },
      h('span', { class: 'bug-ic' }, icon(state(b) === 'open' ? 'alert' : 'check', 14)),
      h('div', { class: 'bug-main' },
        h('div', { class: 'bug-head' },
          b.url ? h('a', { class: 'bug-title', href: safeUrl(b.url), target: '_blank', rel: 'noopener noreferrer', title: b.url }, `Баг-репорт №${b.n}`, icon('arrowUpRight', 12))
            : h('b', { class: 'bug-title' }, `Баг-репорт №${b.n}`),
          h('span', { class: 'bug-pill' }, LABEL[state(b)])),
        h('div', { class: 'bug-meta' }, [fmtDate(String(b.at).slice(0, 10)), (personById(b.by) || {}).name].filter(Boolean).join(' · ')),
        b.text && h('div', { class: 'bug-text' }, b.text))))));
}

/**
 * «Аккаунт в сторе» в карточке разработчика: заявки нет — «Оставить заявку на аккаунт» (окно с комментарием для RM);
 * есть — у кого она и в каком состоянии, готово — ссылка на Google Doc с данными.
 */
function accountRequestBlock(t) {
  const box = h('div', { class: 'qa-bar acc-req-bar' }, icon('lock', 15), h('span', { class: 'muted' }, 'Аккаунт в сторе…'));
  const paint = a => {
    if (a && a.notAllowed) return box.remove(); // не New App — аккаунт уже есть, заявка не нужна
    if (!a) {
      return fill(box, icon('lock', 15), h('span', null, 'Нужен аккаунт в сторе?'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary sm', onclick: () => openAccountRequest(t, paint) }, 'Оставить заявку на аккаунт'));
    }
    const rm = personById(a.assigneeId);
    const STATE = { todo: 'заявка у RM', progress: 'RM заводит', done: 'готов' };
    fill(box, icon(a.state === 'done' ? 'check' : 'lock', 15),
      h('span', null, 'Аккаунт: ', h('b', null, STATE[a.state] || a.state), rm && a.state !== 'done' ? ' · ' + rm.name : ''),
      h('span', { class: 'spacer' }),
      a.url && h('a', { class: 'btn sm', href: safeUrl(a.url), target: '_blank', rel: 'noopener noreferrer', title: a.url }, icon('link', 13), 'Google Doc'));
  };
  call('getAccountRequest', { taskId: t.id }).then(paint).catch(() => box.remove());
  return box;
}

/**
 * «Бэкенд» в карточке разработчика: «Запросить бэкенд» раскрывает поле прямо здесь (что нужно) → «Отправить» —
 * задача падает тому, кто ведёт запрос (PM). Ниже — отправленные запросы: текст, у кого, состояние.
 */
const BE_FORM = new Map(); // открытая форма и черновик запроса на бэкенд по id этапа — перерисовка карточки их не стирает
function backendRequestBlock(t) {
  const box = h('div', { class: 'be-block' });
  let list = [];
  const keep = BE_FORM.get(t.id) || { open: false, draft: '' };
  BE_FORM.set(t.id, keep);
  let open = keep.open;
  let off = t.backendNeed === 'no'; // «Бэкенд не нужен» (апдейт без сервера) — метки на карточке нет
  const setOff = v => send('setBackendNeed', { taskId: t.id, off: v })
    .then(() => { off = v; t.backendNeed = v ? 'no' : ''; paint(); toast(v ? 'Отмечено: бэкенд не нужен' : 'Отметка «не нужен» снята'); reloadBoard().catch(() => {}); })
    .catch(showErr);
  const STATE = { todo: 'ждёт', progress: 'в работе', done: 'готово' };
  // запросили по ошибке — отменить: задача на бэкенд удаляется (у того, на кого упала, она пропадает)
  const cancelReq = async (b, btn) => {
    const who = personById(b.assigneeId);
    if (!await confirmDlg(`Задача на бэкенд${who ? ' у ' + who.name : ''} удалится. Вернуть её будет нельзя — только запросить заново.`,
      { title: 'Отменить запрос на бэкенд?', ok: 'Отменить запрос', cancel: 'Оставить', danger: true })) return;
    btn.disabled = true;
    try {
      await send('cancelBackendRequest', { id: b.id });
      list = list.filter(x => x.id !== b.id);
      toast('Запрос на бэкенд отменён');
      paint();
      reloadBoard().catch(() => {});
    } catch (e) { btn.disabled = false; showErr(e); }
  };
  let draft = keep.draft; // текст открытой формы — перерисовка блока и карточки его не стирает
  let focusForm = false; // фокус в поле — только при открытии формы или если он там уже был
  const save = () => { keep.open = open; keep.draft = draft; };
  // после закрытия формы фокус — на кнопку запроса (клавиатура не теряет место)
  const focusAsk = () => box.querySelector('.be-ask')?.focus({ preventScroll: true });
  const openForm = () => { open = true; focusForm = true; save(); paint(); };
  const closeForm = () => { open = false; draft = ''; save(); paint(); focusAsk(); };
  const paint = () => {
    const old = box.querySelector('.be-form textarea');
    const hadFocus = !!old && document.activeElement === old;
    const sel = hadFocus ? [old.selectionStart, old.selectionEnd] : null;
    const ta = open && autosize(h('textarea', { class: 'inp', rows: 2, maxlength: 5000, 'data-esc-local': '',
      placeholder: 'Что нужно по бэкенду: эндпоинт, данные, интеграция, к какому сроку…', value: draft, oninput: e => { draft = e.target.value; save(); } }));
    const submit = async btn => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      btn.disabled = true;
      try {
        await send('requestBackend', { taskId: t.id, text });
        open = false; draft = ''; save();
        list = await call('getBackendRequests', { taskId: t.id }).catch(() => list);
        const to = personById((list[list.length - 1] || {}).assigneeId);
        toast(to ? `Запрос на бэкенд ушёл: ${to.name}` : 'Запрос на бэкенд отправлен');
        paint();
        focusAsk();
      } catch (e) { btn.disabled = false; showErr(e); }
    };
    if (ta) ta.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeForm(); }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(box.querySelector('.be-send')); }
    });
    fill(box,
      off && !list.length
        // отмечено «не нужен»: так и пишем; передумали — «Нужен» возвращает кнопку запроса
        ? h('div', { class: 'qa-bar be-bar be-off' }, icon('code', 15), h('span', null, 'Бэкенд не нужен'), h('span', { class: 'spacer' }),
          h('button', { class: 'btn ghost sm', onclick: () => setOff(false) }, 'Нужен бэкенд'))
        : h('div', { class: 'qa-bar be-bar' }, icon('code', 15),
          h('span', null, list.length ? 'Бэкенд' : 'Нужен бэкенд?'), h('span', { class: 'spacer' }),
          !open && !list.length && h('button', { class: 'btn ghost sm', title: 'Этому приложению сервер не нужен — метки «Бэкенд не запрошен» на карточке не будет', onclick: () => setOff(true) }, 'Бэкенд не нужен'),
          !open && h('button', { class: 'btn be-ask ' + (list.length ? 'ghost' : 'primary') + ' sm', onclick: openForm }, list.length ? 'Ещё запрос' : 'Запросить бэкенд')),
      open && h('div', { class: 'be-form' }, ta,
        h('div', { class: 'edit-actions' },
          h('button', { class: 'btn primary sm be-send', onclick: e => submit(e.currentTarget) }, icon('send', 13), 'Отправить'),
          h('button', { class: 'btn ghost sm', onclick: closeForm }, 'Отмена'))),
      list.length > 0 && h('div', { class: 'be-list' }, list.map(b => {
        const who = personById(b.assigneeId);
        return h('div', { class: 'be-row' + (b.state === 'done' ? ' done' : '') },
          h('span', { class: 'be-state ' + b.state }, b.state === 'done' && icon('check', 12), STATE[b.state] || b.state),
          isStaff() ? h('button', { class: 'link-btn be-text', title: b.text, onclick: () => peekTask(t.unitId, b.id) }, b.text) : h('span', { class: 'be-text', title: b.text }, b.text),
          who ? avatar(who, 'sm') : h('span', { class: 'muted' }, '—'),
          b.state !== 'done' ? h('button', { class: 'btn ghost sm be-cancel', title: 'Запросили по ошибке — задача на бэкенд удалится', onclick: e => cancelReq(b, e.currentTarget) }, 'Отменить')
            : h('span', { class: 'be-cancel-gap' }));
      })));
    if (ta && (focusForm || hadFocus)) {
      focusForm = false;
      ta.focus();
      if (sel) ta.setSelectionRange(sel[0], sel[1]);
    }
  };
  paint();
  // функции в базе ещё нет (схему не обновили) — блок просто не показываем
  call('getBackendRequests', { taskId: t.id }).then(r => { list = r; paint(); }).catch(() => box.remove());
  return box;
}

/** Окно заявки на аккаунт: комментарий для RM (нюансы: аккаунт клиента, бандл, особые условия…). */
function openAccountRequest(t, onDone) {
  const ta = h('textarea', { class: 'inp', rows: 4, maxlength: 5000, placeholder: 'Нюансы для RM: чей аккаунт, Bundle ID, особые условия…' });
  modal({
    title: 'Заявка на аккаунт',
    cls: 'dlg',
    body: [h('p', { class: 'hint' }, 'RM получит задачу «Аккаунт» и заведёт аккаунт в сторе. Данные (почта, Terms / Privacy, Bundle ID, App ID, API-ключ) он положит в Google Doc — ссылка появится здесь. Релиз будет ждать аккаунт.'),
      field('Комментарий', ta)],
    actions: [{ label: 'Отмена' }, { label: 'Оставить заявку', primary: true, action: async close => {
      await send('requestAccount', { taskId: t.id, comment: ta.value.trim() });
      close();
      toast('Заявка на аккаунт ушла RM');
      onDone(await call('getAccountRequest', { taskId: t.id }).catch(() => null));
    } }],
  });
  setTimeout(() => ta.focus(), 0);
}

/** QA: «Вернуть в разработку» — баг-репорт №N (ссылка и/или текст) уйдёт в этап разработки, он снова в работе, тестирование ждёт. */
export function openQaReturn(t) {
  const n = (t.bugs || []).length + 1;
  const url = h('input', { class: 'inp', type: 'url', maxlength: 2000, placeholder: 'https://… ссылка на баг-репорт' });
  const ta = h('textarea', { class: 'inp', rows: 4, maxlength: 5000, placeholder: 'Коротко, если нужно: 1. Краш при открытии онбординга…' });
  modal({
    title: `Баг-репорт №${n}`,
    cls: 'dlg',
    body: [h('p', { class: 'hint' }, 'Разработка снова будет в работе у исполнителя, баг-репорт появится в его карточке. Тестирование подождёт.'),
      field('Ссылка на баг-репорт', url), field('Комментарий', ta)],
    actions: [{ label: 'Отмена' }, { label: 'Вернуть в разработку', primary: true, action: async close => {
      if (!url.value.trim() && !ta.value.trim()) { url.focus(); return; }
      await send('qaReturn', { taskId: t.id, url: url.value.trim(), text: ta.value.trim() });
      close();
      toast(`Баг-репорт №${n} отправлен, задача вернулась в разработку`);
      if (S.board && S.board.unit.id === t.unitId) await reloadBoard().catch(() => {});
      refreshPanel(t);
    } }],
  });
  setTimeout(() => url.focus(), 0);
}

/** Команда релиза (для RM): PM, дизайн, разработка, тестирование, тексты — кто делал приложение. */
function releaseTeamBlock(t) {
  const box = h('div', { class: 'rel-team' });
  const ROLES = [['pm', 'PM'], ['design', 'Дизайн'], ['ios', 'Разработка'], ['qa', 'Тестирование'], ['meta', 'Тексты ASO']];
  call('getReleaseTeam', { taskId: t.id }).then(team => {
    if (S.panelTaskId !== t.id) return;
    fill(box, h('div', { class: 'rel-team-title' }, 'Команда'),
      ROLES.filter(([k]) => (team[k] || []).length).map(([k, label]) => h('div', { class: 'prop' }, h('label', null, label),
        h('div', { class: 'rel-team-people' }, team[k].map(id => personById(id)).filter(Boolean).map(p => h('span', { class: 'rel-person' }, avatar(p, 'sm'), p.name))))));
  }).catch(() => fill(box));
  return box;
}

/** Меню «Из шаблона»: свои шаблоны чеклистов; onPick(items). */
function templateMenu(anchor, onPick) {
  const list = clTemplates();
  menu(anchor, [{ title: 'Шаблон чеклиста' },
    ...list.map(x => ({ label: `${x.name} · ${x.items.length}`, icon: 'checklist', action: () => onPick(x.items) })),
    !list.length && h('p', { class: 'muted', style: { padding: '4px 10px', margin: 0 } }, 'Шаблонов пока нет'),
    { sep: true },
    { label: 'Шаблоны чеклистов…', icon: 'settings', action: () => openTemplatesEditor() }]);
}

/**
 * «Раздать» (лид — свой этап): строки «что сделать — кому — срок — шаблон чеклиста». Сотрудники — люди позиции в юните,
 * рядом — сколько у них открытых задач. ТЗ, описание и ссылки подзадачи берут из этапа; этап закроется, когда закроют все.
 */
function openSplit(t, people) {
  const load = id => (S.board && !S.board.partial && S.board.unit.id === t.unitId ? S.board.tasks.filter(x => !x.archived && !taskDone(x) && x.assigneeId === id).length : null);
  const rows = h('div', { class: 'split-rows' });
  const lines = [];
  const add = (focus = true) => {
    const title = h('input', { class: 'inp', maxlength: 500, placeholder: 'Что сделать, например «Онбординг»' });
    const who = h('select', { class: 'inp', 'aria-label': 'Кому' }, h('option', { value: '' }, '— кому —'),
      people.map(p => { const n = load(p.id); return h('option', { value: p.id }, p.name + (n == null ? '' : ` · ${n} в работе`)); }));
    if (people.length === 1) who.value = people[0].id;
    const due = h('input', { class: 'inp', type: 'date', value: t.dueDate || '', 'aria-label': 'Срок' });
    const tpl = templateSelect(() => {});
    const row = h('div', { class: 'split-row' }, title, who, due, tpl,
      h('button', { class: 'icon-btn sm', title: 'Убрать строку', onclick: () => { lines.splice(lines.indexOf(line), 1); row.remove(); } }, icon('x', 14)));
    const line = { title, who, due, tpl };
    lines.push(line);
    rows.append(row);
    title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } });
    if (focus) title.focus();
  };
  add(false);
  modal({
    title: 'Раздать · ' + t.title,
    cls: 'dlg dlg-w sp-dlg',
    body: [
      h('p', { class: 'hint', style: { margin: '0 0 10px' } }, 'Подзадачи получат ТЗ, описание и ссылки этого этапа. Вы — ревьюер; этап закроется сам, когда примете все подзадачи.'),
      h('div', { class: 'split-head muted' }, h('span', null, 'Что сделать'), h('span', null, 'Кому'), h('span', null, 'Срок'), h('span', null, 'Чеклист'), h('span')),
      rows,
      h('button', { class: 'btn sm', onclick: () => add() }, icon('plus', 13), 'Строка'),
    ],
    actions: [{ label: 'Отмена' }, {
      label: 'Раздать', primary: true,
      action: async close => {
        const items = lines.map(l => ({ title: l.title.value.trim(), assigneeId: l.who.value, dueDate: l.due.value, checklist: l.tpl.items() })).filter(x => x.title);
        if (!items.length) { lines[0] && lines[0].title.focus(); return; }
        if (items.some(x => !x.assigneeId)) { toast('Выберите, кому каждая подзадача', { type: 'error' }); return; }
        const created = await send('splitTask', { taskId: t.id, items });
        close();
        toast(`Роздано: ${created.length}`);
        S.peekStamp = null; // сам этап не менялся, но страница под карточкой (дашборд, «Раздано») устарела — перерисуется при закрытии
        if (S.board && S.board.unit.id === t.unitId) { await reloadBoard().catch(() => {}); }
        refreshPanel(t);
      },
    }],
  });
}

async function handOver(t, p) {
  try {
    const saved = await send('handOverTask', { taskId: t.id, personId: p.id });
    Object.assign(t, saved);
    toast('Передано: ' + p.name);
    await reloadBoard().catch(() => {});
    if (S.panelTaskId === t.id) openTask(t.id);
  } catch (e) { showErr(e); }
}

/** Перейти на доску юнита (из карточки, открытой поверх дашборда — с этой же задачей). */
function openUnitBoard(t) {
  const unitId = S.board.unit.id;
  const taskId = t && t.id ? t.id : null;
  S.peek = false;
  closePanel();
  navigate({ unit: unitId, mode: 'board', task: taskId });
}

/** Действия карточки задачи — одним меню «⋯»: вид, ссылка, доска; руководителю ещё дубль, перенос, архив, удаление. */
function panelMenu(anchor, t, staff) {
  const others = S.board.units.filter(x => x.id !== S.board.unit.id && !x.archived);
  menu(anchor, [
    { label: cardCenter() ? 'Открывать справа' : 'Открывать по центру', icon: cardCenter() ? 'panelSide' : 'panelCenter', action: () => { LS.set('cardMode', cardCenter() ? 'side' : 'center'); openTask(t.id); } },
    { label: 'Скопировать ссылку', icon: 'link', action: () => copyLink(t) },
    S.peek && !ceoDefault() && { label: 'Открыть на доске юнита', icon: 'board', action: () => openUnitBoard(t) },
    canWatch() && { label: isWatched('task', t.id) ? 'Не отслеживать на дашборде' : 'Отслеживать на дашборде', icon: 'eye', action: () => toggleWatch('task', t.id, t.unitId, t.title) },
    staff && { sep: true },
    staff && { label: 'Дублировать', icon: 'copy', action: () => duplicateTask(t) },
    staff && others.length > 0 && { label: 'Перенести в другой юнит…', icon: 'arrow', action: () => moveTaskDialog(t) },
    staff && (t.kind !== 'request' || isSuper()) && { label: t.archived ? 'Вернуть из архива' : 'В архив', icon: 'archive', action: () => { patchTask(t, { archived: !t.archived }); refreshPanel(t); } },
    staff && { sep: true },
    // запрос CEO и этапы приложения удаляет только CEO
    staff && (!['request', 'stage'].includes(t.kind) || isSuper()) && { label: 'Удалить', icon: 'trash', danger: true, action: () => deleteTaskUndoable(t) },
  ]);
}

function copyLink(t) {
  const url = location.origin + location.pathname + '#/u/' + t.unitId + '?task=' + t.id;
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
    .then(() => toast('Ссылка на ' + taskKey(t) + ' скопирована'), () => toast(url));
}

/* ---------- ссылки ---------- */

/** То же, что share_task_link в базе, — на загруженной доске: ссылка уходит потомкам задачи (этапам, подзадачам). */
function shareLinkLocal(t, fieldId, url, old) {
  const tasks = (S.board && S.board.tasks) || [];
  const fam = new Set([t.id]);
  for (let grew = true; grew;) { grew = false; for (const x of tasks) if (!fam.has(x.id) && fam.has(x.parentId)) { fam.add(x.id); grew = true; } }
  for (const x of tasks) {
    if (x.id === t.id || !fam.has(x.id)) continue;
    const ls = x.links || (x.links = {});
    const cur = ls[fieldId] || '';
    if (url && (cur === '' || cur === old)) ls[fieldId] = url;
    else if (!url && old && cur === old) delete ls[fieldId];
  }
}

/** Ссылки задачи (Figma, GitHub…): только поля, открытые позиции человека. Правка на месте: карандаш → поле → Enter. */
function linksBlock(t, editable) {
  const fields = visibleLinkFields();
  const links = t.links || (t.links = {});
  if (!fields.length || (!editable && !fields.some(f => links[f.id]))) return null;
  const box = h('div', { class: 'block' });
  const row = f => {
    const url = links[f.id] || '';
    const el = h('div', { class: 'link-row' });
    const view = () => fill(el,
      h('span', { class: 'lf-ic' }, brandIcon(brandOf(f.name, f.kind, url), 15, f.kind === 'link' ? 'link' : f.kind)),
      h('span', { class: 'link-name' }, f.name),
      url
        ? h('a', { class: 'link-url', href: safeUrl(url), target: '_blank', rel: 'noopener noreferrer', title: url }, url.replace(/^https?:\/\/(www\.)?/, ''))
        : editable ? h('button', { class: 'link-add', onclick: edit }, 'Добавить ссылку') : h('span', { class: 'muted' }, '—'),
      editable && url && h('button', { class: 'icon-btn sm link-edit', title: 'Изменить', onclick: edit }, icon('edit', 13)));
    const edit = () => {
      const inp = h('input', { class: 'inp sm', value: url, placeholder: 'https://…', maxlength: 2000 });
      const save = async () => {
        const v = inp.value.trim();
        if (v === url) return view();
        inp.disabled = true;
        try {
          const saved = await send('setTaskLink', { taskId: t.id, fieldId: f.id, url: v });
          if (saved) links[f.id] = saved; else delete links[f.id];
          shareLinkLocal(t, f.id, saved || '', url);
          if (!S.peek) renderTasks();
          fill(box, ...draw());
        } catch (e) { inp.disabled = false; showErr(e); }
      };
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); save(); }
        if (e.key === 'Escape') { e.stopPropagation(); view(); }
      });
      fill(el, h('span', { class: 'lf-ic' }, brandIcon(brandOf(f.name, f.kind, url), 15, f.kind === 'link' ? 'link' : f.kind)), h('span', { class: 'link-name' }, f.name), inp,
        h('button', { class: 'btn primary sm', onclick: save }, 'OK'),
        h('button', { class: 'btn ghost sm', onclick: view }, 'Отмена'));
      inp.focus();
      inp.select();
    };
    view();
    return el;
  };
  // CEO: кому какие ссылки видны — настраивается по позициям («Настройки → Автоматизации → Ссылки»)
  const who = isSuper() && h('button', { class: 'link-btn links-who', title: 'Какие ссылки видит каждая позиция', onclick: () => {
    location.hash = '#/settings?tab=automations';
    const go = (n = 0) => { const el = document.getElementById('link-fields'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); else if (n < 20) setTimeout(() => go(n + 1), 150); };
    go();
  } }, icon('eye', 13), 'Кому видно');
  const draw = () => [h('div', { class: 'block-title links-title' }, 'Ссылки', who),
    h('div', { class: 'links' }, fields.filter(f => editable || links[f.id]).map(row))];
  fill(box, ...draw());
  return box;
}

/* ---------- описание ---------- */

function descriptionBlock(t, label, editable) {
  const box = h('div', { class: 'block' });
  const view = () => fill(box,
    h('div', { class: 'block-title' }, label, h('span', { class: 'spacer' }),
      editable && t.description && h('button', { class: 'link-btn', onclick: edit }, 'Изменить')),
    t.description
      ? h('div', { class: 'desc-view' + (editable ? '' : ' readonly'), title: editable ? 'Нажмите, чтобы изменить' : '', onclick: e => { if (editable && !e.target.closest('a') && !getSelection().toString()) edit(); } }, linkify(t.description))
      : editable ? h('button', { class: 'desc-empty', onclick: edit }, 'Добавьте описание: контекст, ссылки, критерии готовности…') : h('p', { class: 'muted' }, 'Описания нет'));
  const edit = () => {
    const ta = attachMentions(autosize(h('textarea', { class: 'inp desc-edit', value: t.description, maxlength: 20000 })), t.unitId);
    const save = () => { if (ta.value.trim() !== t.description) patchTask(t, { description: ta.value.trim() }); view(); };
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
      if (e.key === 'Escape') { e.stopPropagation(); view(); }
    });
    fill(box, 
      h('div', { class: 'block-title' }, label),
      ta,
      h('div', { class: 'edit-actions' },
        h('button', { class: 'btn primary sm', onclick: save }, 'Сохранить'),
        h('button', { class: 'btn ghost sm', onclick: view }, 'Отмена'),
        h('span', { class: 'hint' }, '⌘/Ctrl + Enter — сохранить')));
    ta.focus();
  };
  view();
  return box;
}

/* ---------- ТЗ ---------- */

/** ТЗ задачи — ссылка: открыть, скопировать, правка кликом по строке. Наследуется этапами и подзадачами от родителя. */
function specBlock(t, editable) {
  const box = h('div', { class: 'block' });
  const view = () => {
    const url = t.specUrl || '';
    fill(box,
      h('div', { class: 'block-title' }, 'ТЗ'),
      url
        ? h('div', { class: 'spec-row' + (editable ? ' editable' : ''), title: editable ? 'Нажмите, чтобы изменить' : '', onclick: e => { if (editable && !e.target.closest('a, button')) edit(); } },
          h('span', { class: 'lf-ic' }, brandIcon(brandOf(url), 15, 'link')),
          h('a', { class: 'spec-url', href: safeUrl(url), target: '_blank', rel: 'noopener noreferrer', title: url }, url.replace(/^https?:\/\/(www\.)?/, '')),
          h('button', { class: 'icon-btn sm', title: 'Скопировать', onclick: () => (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Ссылка на ТЗ скопирована'), () => toast(url)) }, icon('copy', 13)))
        : editable ? h('button', { class: 'desc-empty spec-empty', onclick: edit }, icon('link', 14), 'Добавить ссылку на ТЗ')
          : h('p', { class: 'muted' }, 'ТЗ нет'));
  };
  const edit = () => {
    const inp = h('input', { class: 'inp', type: 'url', value: t.specUrl || '', placeholder: 'https://docs.google.com/…', maxlength: 2000 });
    const save = () => { const v = inp.value.trim(); if (v !== (t.specUrl || '')) patchTask(t, { specUrl: v }).then(() => refreshPanel(t)); else view(); };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      if (e.key === 'Escape') { e.stopPropagation(); view(); }
    });
    inp.addEventListener('blur', save);
    fill(box, h('div', { class: 'block-title' }, 'ТЗ'), inp);
    inp.focus();
  };
  view();
  return box;
}

/* ---------- чеклист ---------- */

function checklistBlock(t, editable) {
  const box = h('div', { class: 'block' });
  if (!editable) {
    const items = t.checklist || [];
    if (!items.length) return null;
    return fill(box, h('div', { class: 'block-title' }, 'Чеклист', h('span', { class: 'muted', style: { fontWeight: 400 } }, items.filter(i => i.done).length + ' из ' + items.length)),
      h('div', { class: 'cl-list' }, items.map(it => h('div', { class: 'cl-item' + (it.done ? ' done' : '') },
        h('input', { type: 'checkbox', checked: it.done, disabled: true }), h('span', { class: 'cl-text' }, it.text)))));
  }
  const update = (next, focusAdd) => { patchTask(t, { checklist: next }); draw(focusAdd); };
  const draw = focusAdd => {
    const items = t.checklist || [];
    const done = items.filter(i => i.done).length;
    const add = h('input', {
      class: 'inp cl-add', placeholder: 'Добавить пункт и нажать Enter', maxlength: 300,
      onkeydown: e => {
        if (e.key !== 'Enter' || !e.target.value.trim()) return;
        e.preventDefault();
        update(items.concat({ id: 'k_' + Math.random().toString(36).slice(2, 12), text: e.target.value.trim(), done: false }), true);
      },
    });
    fill(box, 
      h('div', { class: 'block-title cl-head' }, 'Чеклист',
        h('span', { class: 'spacer' }),
        h('button', { class: 'link-btn', onclick: e => { e.stopPropagation(); templateMenu(e.currentTarget, list => update(items.concat(list.map(text => ({ id: 'k_' + Math.random().toString(36).slice(2, 12), text, done: false }))))); } }, 'Из шаблона'),
        done > 0 && h('button', { class: 'link-btn', onclick: () => update(items.filter(i => !i.done)) }, 'Убрать выполненные'),
        items.length > 0 && h('span', { class: 'muted cl-count' }, done + ' из ' + items.length)),
      h('div', { class: 'cl-list' }, items.map(it => h('div', { class: 'cl-item' + (it.done ? ' done' : '') },
        h('input', { type: 'checkbox', checked: it.done, onchange: e => update(items.map(x => (x === it ? { ...x, done: e.target.checked } : x))) }),
        h('input', {
          class: 'cl-text', value: it.text, maxlength: 300,
          onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
          onchange: e => {
            const v = e.target.value.trim();
            update(v ? items.map(x => (x === it ? { ...x, text: v } : x)) : items.filter(x => x !== it));
          },
        }),
        h('button', { class: 'icon-btn sm cl-del', title: 'Удалить пункт', onclick: () => update(items.filter(x => x !== it)) }, icon('x', 14))))),
      add);
    if (focusAdd) add.focus();
  };
  draw();
  return box;
}

/* ---------- комментарии и история ---------- */

function discussionBlock(t, editable) {
  let tab = 'comments';
  let data = null;
  let editing = null;
  const box = h('div', { class: 'block' });

  const load = async () => {
    try {
      data = await call('getTaskExtras', { taskId: t.id });
      t.commentCount = data.comments.length;
      if (S.panelTaskId === t.id) draw();
    } catch (e) { showErr(e); }
  };

  const tabBtn = (id, label, n) => h('button', { class: 'tab' + (tab === id ? ' on' : ''), onclick: () => { tab = id; draw(); } },
    label, n ? h('span', { class: 'muted' }, ' ' + n) : null);

  const comment = c => {
    const p = personById(c.authorId);
    const sticker = stickerOf(c.text);
    const isEditing = !sticker && editing === c.id;
    let ta;
    return h('div', { class: 'comment' },
      avatar(p),
      h('div', { class: 'comment-main' },
        h('div', { class: 'comment-head' },
          h('b', null, whoName(c.authorId)),
          h('span', { class: 'when', title: fmtDateTime(c.at) }, relTime(c.at) + (c.editedAt ? ' · изменено' : '')),
          !isEditing && (isStaff() || c.authorId === S.meId) && h('span', { class: 'actions' },
            !sticker && h('button', { class: 'link-btn', onclick: () => { editing = c.id; draw(); } }, 'Изменить'),
            h('button', { class: 'link-btn danger', onclick: () => removeComment(c) }, 'Удалить'))),
        isEditing
          ? [
            ta = attachMentions(autosize(h('textarea', { class: 'inp', value: c.text, style: { marginTop: '6px' } })), t.unitId),
            h('div', { class: 'edit-actions' },
              h('button', {
                class: 'btn primary sm', onclick: () => {
                  const text = ta.value.trim();
                  if (!text) return;
                  send('updateComment', { id: c.id, text }).then(saved => { Object.assign(c, saved); editing = null; draw(); }).catch(showErr);
                },
              }, 'Сохранить'),
              h('button', { class: 'btn ghost sm', onclick: () => { editing = null; draw(); } }, 'Отмена')),
          ]
          : sticker
            ? h('img', { class: 'comment-sticker', src: STICKERS[sticker].src, alt: 'Стикер', width: 128, height: 128 })
            : h('div', { class: 'comment-text' }, linkify(c.text))));
  };

  const removeComment = async c => {
    if (!(await confirmDlg('', { title: 'Удалить комментарий?', ok: 'Удалить', danger: true }))) return;
    data.comments = data.comments.filter(x => x !== c);
    t.commentCount = data.comments.length;
    draw();
    renderTasks();
    send('deleteComment', { id: c.id }).catch(e => { showErr(e); load(); });
  };

  const composer = () => {
    const ta = attachMentions(autosize(h('textarea', { class: 'inp', rows: 1, placeholder: 'Написать комментарий', title: '@ — отметить человека · ⌘/Ctrl + Enter — отправить', maxlength: 5000 })), t.unitId);
    const post = (text, onFail) => send('addComment', () => ({ taskId: t.id, text })).then(c => {
      data.comments.push(c);
      t.commentCount = data.comments.length;
      renderTasks();
      load(); // подтянуть запись в историю
    }).catch(e => { onFail?.(); showErr(e); });
    const submit = () => {
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      post(text, () => { ta.value = text; });
    };
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } });
    // личные стикеры — кнопка только у владельца
    const mine = stickersFor(me(), S.stickers);
    const stickerBtn = mine.length > 0 && h('button', {
      class: 'sticker-btn', title: 'Отправить стикер', 'aria-label': 'Отправить стикер',
      onclick: () => post(stickerText(mine[0])),
    }, h('img', { src: STICKERS[mine[0]].src, alt: '', width: 28, height: 28 }));
    // макет 15: поле-пилюля 44, «Отправить» внутри справа
    return h('div', { class: 'composer pill' }, h('div', { class: 'grow' }, ta), stickerBtn, h('button', { class: 'btn primary sm', onclick: submit }, 'Отправить'));
  };

  const history = () => (data.activity.length
    ? h('div', { class: 'timeline' }, data.activity.map(a => {
      return h('div', { class: 'tl-item' },
        h('span', { class: 'tl-dot' }),
        h('div', null,
          h('div', null, h('b', null, whoName(a.actorId)), ' · ', activityText(a)),
          h('div', { class: 'tl-when', title: fmtDateTime(a.at) }, relTime(a.at))));
    }))
    : h('p', { class: 'muted' }, 'Пока пусто'));

  const draw = () => {
    fill(box, 
      h('div', { class: 'tabs' }, tabBtn('comments', 'Комментарии', data ? data.comments.length : t.commentCount), tabBtn('history', 'История')),
      !data
        ? h('div', { class: 'muted' }, 'Загрузка…')
        : tab === 'comments'
          ? [data.comments.map(comment), editable ? composer() : !data.comments.length && h('p', { class: 'muted' }, 'Комментариев нет')]
          : history());
  };
  draw();
  load();
  return box;
}

/* ---------- свойства (правая колонка) ---------- */

/** Значение только для чтения в правой колонке. */
const ro = node => h('div', { class: 'ro-value' }, node || h('span', { class: 'muted' }, '—'));


/** Приоритет в карточке релиза: значок и название (R04). */
function prioRo(t, f) {
  const p = priorityOf(t, f);
  return p ? [prioMark(p.opt, f.options.indexOf(p.opt), f.options.length, 16), p.opt.name] : fmtValue(f, t.fields[f.id]);
}

function sideBlock(t, { staff, editable }) {
  // лид ведёт чужие задачи своей зоны: отдаёт людям зоны и двигает срок; свои задачи — как раньше (передать / раздать)
  const zone = !staff && t.assigneeId !== S.meId && inMyZone(t) && !taskDone(t);
  const u = S.board.unit;
  const B = u.settings.builtins;
  const props = h('div', { class: 'props' });
  const prop = (label, control, opts = {}) => {
    if (opts.empty) (control.querySelector('.inp') || control).classList.add('empty-req');
    props.append(h('div', { class: 'prop' }, h('label', { class: opts.required ? 'req' : '' }, label), control, opts.after));
  };

  const dot = statusDot(colColor(colById(t.status)), 9);
  prop(B.status.label, h('div', { class: 'status-wrap' }, dot,
    h('select', {
      class: 'inp', value: colById(t.status).id, disabled: !editable,
      onchange: e => { dot.style.background = colColor(colById(e.target.value)); patchTask(t, { status: e.target.value }); },
    }, u.settings.columns.map(c => h('option', { value: c.id }, c.name)))));

  // приложение обычной задачи: CEO и PM меняют (только приложения этого юнита), остальным — названием
  if (!t.kind && !t.parentId) {
    const app = appById(t.appId);
    const list = S.apps.filter(a => (!a.archived && a.unitId === t.unitId) || a.id === t.appId).sort((x, y) => x.name.localeCompare(y.name, 'ru'));
    if (staff && list.length) {
      prop('Приложение', h('select', { class: 'inp', 'aria-label': 'Приложение', onchange: e => { patchTask(t, { appId: e.target.value }); refreshPanel(t); } },
        h('option', { value: '' }, 'Без приложения'), list.map(a => h('option', { value: a.id, selected: a.id === t.appId }, a.name))));
    } else if (app) prop('Приложение', ro(h('span', null, app.name)));
  }

  // Порядок: Статус → Приложение → Исполнитель → Срок → Приоритет и поля. «Команды» в карточке нет (не нужна — решение заказчика);
  // позиция не показывается — её ставит исполнитель (основная позиция), видимость считается по ней.

  if (!B.assignee.hidden && !staff && !zone) {
    const p = personById(t.assigneeId);
    // лид может отдать свою задачу своим людям в этом юните (выданным CEO/PM)
    // на ревью у лида — только «Правки / Аппрув»: раздавать и передавать можно, пока задача у него в работе
    const onReview = !!t.reviewFrom && t.status === ((u.settings.review || {}).column || '');
    const handover = me() && me().access === 'lead' && t.assigneeId === S.meId && !taskDone(t) && !onReview && handoverPeople(t);
    // людей лиду ещё не выдали — кнопки видны, но неактивны, с подсказкой
    const noPeople = handover && !handover.length ? (S.leadPeopleState === 'ok' ? 'Вам пока не выдали людей — попросите CEO или PM юнита'
      : S.leadPeopleState === 'error' ? 'Не удалось загрузить ваших людей — обновите страницу' : 'Загружаем ваших людей…') : '';
    prop(B.assignee.label, ro(p && h('span', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' } }, avatar(p, 'sm'), p.name)), {
      after: handover && h('div', { class: 'quick-chips' },
        h('button', { class: 'quick-chip primary', disabled: !!noPeople, title: noPeople || 'Разложить на подзадачи своим людям', onclick: () => openSplit(t, handover) }, icon('layers', 12), 'Раздать'),
        h('button', {
          class: 'quick-chip', disabled: !!noPeople, title: noPeople || '', onclick: e => { e.stopPropagation(); menu(e.currentTarget, [{ title: 'Передать целиком' },
            ...handover.map(x => ({ label: x.name, icon: 'user', action: () => handOver(t, x) }))]); },
        }, icon('users', 12), 'Передать целиком')),
    });
  } else if (!B.assignee.hidden) {
    // макет 15: аватар 34 и имя; выбор — по клику на имя
    const cur = personById(t.assigneeId);
    prop(B.assignee.label, h('div', { class: 'assignee-wrap' }, cur && avatar(cur, 'md'), assigneeSelect(t.assigneeId, v => {
      const p = personById(v);
      // команды ещё нет — берём первую команду исполнителя
      const patch = { assigneeId: v };
      // команду проставляют только CEO и PM — лиду база её менять не даёт, и вся смена исполнителя откатилась бы
      if (!zone && p && !t.teamId && (p.teamIds || []).length) patch.teamId = p.teamIds[0];
      patchTask(t, patch).then(() => refreshPanel(t));
    }, zone ? { ids: zonePeople(t) } : undefined)), {
      after: !zone && S.meId && t.assigneeId !== S.meId && h('div', { class: 'quick-chips' }, h('button', {
        class: 'quick-chip', onclick: () => { patchTask(t, { assigneeId: S.meId }); refreshPanel(t); },
      }, icon('user', 12), 'Назначить на меня')),
    });
  }

  // ревьюер задачи; у старых задач его нет — тогда показываем того, кому её отдаст настройка ревью юнита

  if (!B.dueDate.hidden && !staff && !zone) {
    const info = dueInfo(t.dueDate, taskDone(t));
    prop(B.dueDate.label, ro(info && h('span', { class: 'due ' + info.cls, title: info.hint }, icon('calendar', 12), info.text)));
  } else if (!B.dueDate.hidden) {
    const info = dueInfo(t.dueDate, taskDone(t));
    const setDue = v => { patchTask(t, { dueDate: v }); refreshPanel(t); };
    // макет 15: срок текстом «14 декабря», календарь — по клику (поле лежит поверх прозрачным)
    const dueText = t.dueDate ? new Date(t.dueDate + 'T00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(t.dueDate.slice(0, 4) !== todayStr().slice(0, 4) ? { year: 'numeric' } : {}) }) : 'Не задан';
    prop(B.dueDate.label, h('label', { class: 'due-wrap' + (t.dueDate ? '' : ' empty') }, h('span', null, dueText),
      h('input', { class: 'due-inp', type: 'date', value: t.dueDate, 'aria-label': B.dueDate.label, onchange: e => setDue(e.target.value), onclick: e => { try { e.target.showPicker(); } catch { /* старый браузер */ } } })), {
      after: h('div', { class: 'quick-chips' },
        info && info.hint && h('span', { class: 'quick-note' + (info.cls === 'overdue' ? ' overdue' : '') }, info.hint),
        !t.dueDate && [
          h('button', { class: 'quick-chip', onclick: () => setDue(addDays(0)) }, 'Сегодня'),
          h('button', { class: 'quick-chip', onclick: () => setDue(addDays(1)) }, 'Завтра'),
          h('button', { class: 'quick-chip', onclick: () => setDue(addDays(7)) }, 'Через неделю'),
        ],
        t.dueDate && h('button', { class: 'quick-chip', title: 'Убрать срок', onclick: () => setDue('') }, icon('x', 11), 'Убрать')),
    });
  }

  const blocking = missingNext(t);
  // приоритет — сразу после срока, остальные поля — следом
  [...activeFields()].sort((a, b) => (b.role === 'priority') - (a.role === 'priority')).forEach(f => {
    const v = t.fields[f.id];
    prop(f.name, editable && (staff || !f.staffOnly)
      ? fieldInput(f, v, val => patchTask(t, { fields: { [f.id]: isEmpty(val) ? null : val } }))
      : ro(isEmpty(v) ? null : t.step === 'release' && f.role === 'priority' ? prioRo(t, f) : f.type === 'url' && safeUrl(v) ? h('a', { href: safeUrl(v), target: '_blank', rel: 'noopener noreferrer' }, v) : fmtValue(f, v)),
    { required: f.required, empty: editable && blocking.includes(f) });
  });

  return h('div', { class: 'panel-side' }, parentBlock(t), props, t.step === 'release' && releaseTeamBlock(t), h('div', { class: 'side-meta', id: 'task-meta' }, metaLines(t)));
}

function metaLines(t) {
  const author = personById(t.createdBy);
  return [
    h('div', null, 'Создана ' + fmtDateTime(t.createdAt) + (author ? ' · ' + author.name : '')),
    h('div', null, 'Обновлена ' + relTime(t.updatedAt)),
  ];
}

/* ---------- контролы полей ---------- */



/**
 * Исполнитель: только участники команды (юнита). Текущий исполнитель вне команды тоже показывается.
 * ids — состав, если не текущая доска (например, форма создания с главной).
 */
/** «Настя · QA»: имя и позиция человека — в списках выбора видно, кто есть кто. */
export const nameWithPos = p => {
  const d = deptById(p.positionId);
  return d ? `${p.name} · ${d.name}` : p.name;
};

export function assigneeSelect(value, onChange, { ids, unitId, teamId } = {}) {
  const team = ids || S.board.members.map(m => m.personId);
  // на доске команды (QA Team и т. п.) — только люди этой команды
  if (teamId === undefined && S.route && S.route.team && (!unitId || unitId === S.route.unit)) teamId = S.route.team;
  // teamId — показываем только людей этой команды; текущий исполнитель остаётся в списке
  const ofTeam = p => !teamId || (p.teamIds || []).includes(teamId);
  const people = team.map(personById).filter(p => p && ((p.active && ofTeam(p)) || p.id === value));
  const outsider = value && !team.includes(value) && personById(value);
  const sel = h('select', {
    class: 'inp', value: value || '',
    onchange: async e => {
      if (e.target.value === '__add') {
        e.target.value = value || '';
        const added = await addMemberDialog(unitId || S.board.unit.id);
        if (added) {
          value = added;
          e.target.insertBefore(h('option', { value: added }, nameWithPos(personById(added))), e.target.querySelector('option[value="__add"]'));
          e.target.value = added;
          onChange(added);
        }
        return;
      }
      value = e.target.value;
      onChange(value);
    },
  },
  h('option', { value: '' }, '— не назначен —'),
  people.map(p => h('option', { value: p.id }, nameWithPos(p) + (ofTeam(p) ? '' : ' (не из этой команды)'))),
  // CEO и RM работают во всех юнитах: пометка «не в юните» к ним не относится
  outsider && h('option', { value: outsider.id }, nameWithPos(outsider) + (['superadmin', 'rm'].includes(outsider.access) ? '' : ' (не в юните)')),
  isSuper() && h('option', { value: '__add' }, '＋ Добавить в команду…'));
  return sel;
}

/** Человек для поля типа «Человек»: активные люди (и текущее значение, даже если отключён). */
export function personSelect(value, onChange) {
  const people = S.people.filter(p => p.active || p.id === value);
  return h('select', { class: 'inp', value: value || '', onchange: e => onChange(e.target.value) },
    h('option', { value: '' }, '— не выбран —'),
    people.map(p => h('option', { value: p.id }, p.name + (p.active ? '' : ' (неактивен)'))));
}

/** Контрол для кастомного поля. onChange(value) — пустое значение означает «очистить». */
export function fieldInput(f, v, onChange) {
  // приоритет — свой список с шевронами (как по всей системе), не нативный select
  if (f.role === 'priority' && f.type === 'select') return prioSelect(f.options || [], v || '', id => onChange(id || null));
  switch (f.type) {
    case 'longtext':
      return autosize(h('textarea', { class: 'inp', rows: 2, value: v == null ? '' : String(v), onchange: e => onChange(e.target.value.trim()) }));
    case 'number':
      return h('input', {
        class: 'inp', type: 'number', step: 'any', value: v === '' || v == null || !isFinite(Number(v)) ? '' : Number(v),
        onchange: e => onChange(e.target.value === '' ? null : Number(e.target.value)),
      });
    case 'date':
      return h('input', { class: 'inp', type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '', onchange: e => onChange(e.target.value) });
    case 'checkbox':
      return h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!v, onchange: e => onChange(e.target.checked || null) }), 'Да');
    case 'url': {
      const a = h('a', { class: 'icon-btn', target: '_blank', rel: 'noopener noreferrer', title: 'Открыть', href: safeUrl(v) || '#', hidden: !safeUrl(v) }, icon('arrow', 15));
      return h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '4px' } },
        h('input', {
          class: 'inp', type: 'url', placeholder: 'https://…', value: v == null ? '' : String(v),
          onchange: e => {
            const val = e.target.value.trim();
            onChange(val);
            a.hidden = !safeUrl(val);
            a.href = safeUrl(val) || '#';
          },
        }), a);
    }
    case 'select':
      return h('select', { class: 'inp', value: optById(f, v) ? v : '', onchange: e => onChange(e.target.value) },
        h('option', { value: '' }, '—'),
        f.options.map(o => h('option', { value: o.id }, o.name)));
    case 'multiselect': {
      let cur = (Array.isArray(v) ? v : []).filter(id => optById(f, id));
      const box = h('div', { class: 'row', style: { gap: '6px' } });
      const draw = () => fill(box, ...(f.options.length ? f.options.map(o => {
        const on = cur.includes(o.id);
        return h('button', {
          type: 'button', class: 'opt-toggle' + (on ? ' on' : ''), style: on ? { background: o.color } : null,
          onclick: () => { cur = on ? cur.filter(x => x !== o.id) : cur.concat(o.id); draw(); onChange(cur.slice()); },
        }, o.name);
      }) : [h('span', { class: 'hint' }, 'Нет вариантов — добавьте их в настройках поля')]));
      draw();
      return box;
    }
    case 'person':
      return personSelect(v, onChange);
    default:
      return h('input', { class: 'inp', value: v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v), onchange: e => onChange(e.target.value.trim()) });
  }
}

/* ================= Создание задачи ================= */

export function openCreateTask(opts = {}) {
  if (!isStaff()) return toast('Создавать задачи могут CEO и PM');
  const units = S.units.filter(u => !u.archived);
  if (!units.length) {
    toast('Сначала создайте юнит');
    return openCreateUnit();
  }
  // opts.parent — родительская задача (подзадача: например, ручная задача под запросом CEO)
  const inBoard = !!S.board && (!opts.unitId || opts.unitId === S.board.unit.id);
  // С дашборда для конкретного человека — его первый юнит, исполнитель и позиция подставлены
  const ownUnit = opts.assigneeId && units.find(u => (u.members || []).includes(opts.assigneeId));
  let unit = inBoard ? S.board.unit : unitById(opts.unitId) || ownUnit || units[0];
  let here = inBoard; // юнит можно сменить: поля и люди берутся из выбранного
  const draft = {
    status: opts.status || '', assigneeId: opts.assigneeId || '', dueDate: '', fields: {}, links: {}, teamId: '',
    departmentId: opts.departmentId || (S.filters.depts.length === 1 && inBoard ? S.filters.depts[0] : ''),
  };

  const title = autosize(h('textarea', { class: 'inp title-field', rows: 1, placeholder: 'Что нужно сделать?', maxlength: 500, value: opts.title || '' }));
  title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitBtn().click(); } });
  const desc = autosize(h('textarea', { class: 'inp', rows: 3, placeholder: 'Описание (необязательно)', maxlength: 20000 }));
  // ТЗ — ссылкой; у подзадачи пусто = возьмётся ТЗ родителя
  const spec = h('input', { class: 'inp', type: 'url', maxlength: 2000, placeholder: opts.parent && opts.parent.specUrl ? 'ТЗ — как у родителя' : 'Ссылка на ТЗ (необязательно)' });
  const more = h('label', { class: 'chk hint' }, h('input', { type: 'checkbox' }), 'Создать ещё одну');
  // Шаблон: подставляет название, описание, позицию, срок и чеклист — дальше можно править
  let used = null;
  const tplNote = h('span', { class: 'hint' });
  const applyTemplate = tpl => {
    used = used === tpl ? null : tpl;
    if (used) {
      title.value = tpl.title || tpl.name;
      desc.value = tpl.description;
      if (tpl.departmentId) draft.departmentId = tpl.departmentId;
      if (tpl.teamId) draft.teamId = tpl.teamId;
      if (tpl.assigneeId) draft.assigneeId = tpl.assigneeId;
      draft.links = { ...tpl.links };
      draft.dueDate = tpl.dueDays >= 0 ? addDays(tpl.dueDays) : draft.dueDate;
      draft.checklist = tpl.checklist.map(i => ({ text: i.text }));
    } else {
      draft.checklist = [];
      draft.links = {};
    }
    tplNote.textContent = draft.checklist && draft.checklist.length ? 'Чеклист из шаблона: ' + draft.checklist.length + ' п.' : '';
    if (tplSel) tplSel.value = used ? used.id : '';
    title.dispatchEvent(new Event('input'));
    desc.dispatchEvent(new Event('input'));
    drawProps();
    drawLinks();
    title.focus();
  };
  const taskTpls = S.templates.filter(x => x.kind !== 'update');
  // макет 34: сверху «Юнит» и «Шаблон» выпадающими списками; выбор шаблона подставляет название, описание, чеклист
  const tplSel = taskTpls.length > 0 && h('select', { class: 'inp', onchange: e => {
    const tpl = taskTpls.find(x => x.id === e.target.value);
    if (tpl) applyTemplate(tpl); else if (used) applyTemplate(used);
  } }, h('option', { value: '' }, 'Без шаблона'), taskTpls.map(tpl => h('option', { value: tpl.id }, tpl.name)));
  // приложение — необязательно, только из выбранного юнита; у подзадачи — как у родителя
  const fixedApp = opts.parent && opts.parent.appId ? opts.parent.appId : '';
  let appId = fixedApp || opts.appId || '';
  const appSel = h('select', { class: 'inp', disabled: !!fixedApp, 'aria-label': 'Приложение', onchange: e => { appId = e.target.value; } });
  const drawApps = () => {
    const list = S.apps.filter(a => (!a.archived && a.unitId === unit.id) || a.id === fixedApp).sort((x, y) => x.name.localeCompare(y.name, 'ru'));
    if (appId && !list.some(a => a.id === appId)) appId = '';
    fill(appSel, h('option', { value: '' }, list.length ? 'Без приложения' : 'В юните нет приложений'), list.map(a => h('option', { value: a.id }, a.name)));
    appSel.value = appId;
  };
  drawApps();
  const tplRow = h('div', { class: 'grid2 create-top' },
    field('Юнит', h('select', { class: 'inp', value: unit.id, disabled: !!opts.parent, onchange: e => { unit = unitById(e.target.value); here = S.board && S.board.unit.id === unit.id; drawApps(); drawProps(); } },
      units.map(u => h('option', { value: u.id }, u.name)))),
    field('Приложение', appSel),
    tplSel && field('Шаблон', tplSel),
    tplNote);
  const props = h('div', { class: 'grid2 create-props' });

  const statusBox = h('div');
  const drawProps = () => {
    const B = unit.settings.builtins;
    fill(statusBox, field(B.status.label, h('select', { class: 'inp', value: draft.status || unit.settings.columns[0].id, onchange: e => { draft.status = e.target.value; } },
      unit.settings.columns.map(c => h('option', { value: c.id }, c.name)))));
    fill(props, 
      !B.assignee.hidden && field(B.assignee.label, h('span', { class: 'sel-av' }, personById(draft.assigneeId) && avatar(personById(draft.assigneeId), 'sm'), assigneeSelect(draft.assigneeId, v => {
        draft.assigneeId = v;
        const p = personById(v);
        // команда — его первая, если не выбрана; позиция — основная, если выбранная не его
        if (p && !draft.teamId && (p.teamIds || []).length) draft.teamId = p.teamIds[0];
        if (p && !(p.positionIds || [p.positionId]).includes(draft.departmentId)) draft.departmentId = p.positionId;
        drawProps();
      }, here ? {} : { ids: unit.members || [], unitId: unit.id }))),
      // позицию не спрашиваем — её подставит исполнитель (или шаблон)
      // макет 34: срок — плашкой «📅 2 нояб.», календарь по клику; исполнитель — с аватаром
      !B.dueDate.hidden && field(B.dueDate.label, h('label', { class: 'inp date-pill' + (draft.dueDate ? '' : ' empty') }, icon('calendar', 14),
        h('span', null, draft.dueDate ? fmtDate(draft.dueDate) : 'Без срока'),
        h('input', { class: 'due-inp', type: 'date', value: draft.dueDate, 'aria-label': B.dueDate.label,
          onchange: e => { draft.dueDate = e.target.value; drawProps(); }, onclick: e => { try { e.target.showPicker(); } catch { /* старый браузер */ } } }))),
      here && [...activeFields()].sort((a, b) => (b.role === 'priority') - (a.role === 'priority')).map(f => field(f.name + (f.required || f.requiredOnCreate ? ' *' : ''),
        fieldInput(f, draft.fields[f.id], v => { if (isEmpty(v)) delete draft.fields[f.id]; else draft.fields[f.id] = v; }))),
      !here && h('div', { class: 'hint', style: { gridColumn: '1 / -1' } }, 'Дополнительные поля юнита можно заполнить в карточке после создания.'));
  };
  drawProps();

  // Ссылки сразу при создании (то, что видно мне по позиции); шаблон подставляет свои
  const linksBox = h('div');
  const drawLinks = () => {
    const fields = visibleLinkFields();
    fill(linksBox, fields.length > 0 && h('div', { class: 'field', style: { marginTop: '14px' } }, h('label', null, 'Ссылки'),
      h('div', { class: 'links' }, fields.map(f => h('div', { class: 'link-row' },
        h('span', { class: 'lf-ic' }, brandIcon(brandOf(f.name, f.kind), 15, f.kind === 'link' ? 'link' : f.kind)), h('span', { class: 'link-name' }, f.name),
        h('input', {
          class: 'inp sm', value: draft.links[f.id] || '', placeholder: 'https://…', maxlength: 2000,
          oninput: e => { if (e.target.value.trim()) draft.links[f.id] = e.target.value.trim(); else delete draft.links[f.id]; },
        }))))));
  };
  drawLinks();

  const close = modal({
    title: opts.parent ? 'Подзадача' : 'Новая задача',
    body: [
      opts.parent && h('div', { class: 'parent-note' }, icon('tree', 13), 'Часть «', h('b', null, opts.parent.title), '»',
        h('span', { class: 'muted' }, ' · ' + opts.parent.key)),
      tplRow, title, desc, props,
      h('details', { class: 'mdl-more' }, h('summary', null, 'Дополнительно'), statusBox, spec, linksBox)],
    footLeft: more,
    actions: [
      { label: 'Отмена' },
      {
        label: 'Создать', primary: true, action: async () => {
          const text = title.value.trim();
          if (!text) { title.focus(); return; }
          const { links, ...rest } = draft;
          const task = await send('createTask', {
            unitId: unit.id, title: text, description: desc.value, specUrl: spec.value.trim(), ...rest,
            parentId: opts.parent ? opts.parent.id : '', appId: fixedApp || appId,
          });
          // ссылки — отдельной таблицей, после создания задачи
          task.links = {};
          for (const [fieldId, url] of Object.entries(links)) {
            task.links[fieldId] = await send('setTaskLink', { taskId: task.id, fieldId, url }).catch(e => { showErr(e); return ''; });
            if (!task.links[fieldId]) delete task.links[fieldId];
          }
          const key = unit.key + '-' + task.num;
          if (S.board && S.board.unit.id === unit.id) {
            S.board.tasks.push(task);
            renderTasks();
          }
          if (more.querySelector('input').checked) {
            title.value = ''; desc.value = '';
            if (used) applyTemplate(used); // сбросить шаблон
            title.focus();
            toast('Создана ' + key);
            return;
          }
          close();
          if (S.board && S.board.unit.id === unit.id && !opts.parent) {
            toast('Создана ' + key, { action: { label: 'Открыть', run: () => navigate({ unit: unit.id, mode: S.route.mode, task: task.id }) } });
          } else {
            // Не уводим со страницы: задачу можно открыть поверх
            toast('Создана ' + key, { action: { label: 'Открыть', run: () => peekTask(unit.id, task.id) } });
            if (opts.onCreated) opts.onCreated(task);
          }
        },
      },
    ],
  });
  const submitBtn = () => $('#modal-root .modal-foot .btn.primary');
  title.focus();
  return close;
}

/* ================= Действия ================= */

export function duplicateTask(t) {
  const unitId = t.unitId;
  send('duplicateTask', { id: t.id }).then(copy => {
    if (!S.board || S.board.unit.id !== unitId) return;
    S.board.tasks.push(copy);
    renderTasks();
    navigate({ unit: unitId, mode: S.route.mode, task: copy.id });
    toast('Создана копия ' + taskKey(copy));
  }).catch(showErr);
}

/** Удаление с возможностью отмены: на сервер уходит через 5 секунд. */
export function deleteTaskUndoable(t) {
  const key = taskKey(t);
  S.board.tasks = S.board.tasks.filter(x => x !== t);
  if (S.panelTaskId === t.id) closeTask();
  renderTasks();
  let undone = false;
  const timer = setTimeout(() => {
    if (!undone) send('deleteTask', () => ({ id: t.id })).catch(e => { showErr(e); reloadBoard(); });
  }, 5000);
  toast('Задача ' + key + ' удалена', {
    duration: 5000,
    action: {
      label: 'Отменить', run: () => {
        undone = true;
        clearTimeout(timer);
        if (S.board && S.board.unit.id === t.unitId) { S.board.tasks.push(t); renderTasks(); }
      },
    },
  });
}

export function moveTaskDialog(t) {
  const others = S.board.units.filter(x => x.id !== S.board.unit.id && !x.archived);
  const dot = h('span', { class: 'sel-dot-mark' });
  const paint = () => { dot.style.background = (others.find(u => u.id === sel.value) || {}).color || ''; };
  const sel = h('select', { class: 'inp', onchange: paint }, others.map(u => h('option', { value: u.id }, u.name)));
  paint();
  modal({
    title: 'Перенести ' + taskKey(t),
    cls: 'dlg',
    body: [
      field('В юнит', h('span', { class: 'sel-dot' }, dot, sel)),
      h('p', { class: 'hint' }, 'Задача получит новый номер. Значения полей, которых нет в том юните, скроются, но не удалятся.'),
    ],
    actions: [
      { label: 'Отмена' },
      {
        label: 'Перенести', primary: true, action: async close => {
          const target = others.find(u => u.id === sel.value);
          const moved = await send('moveTask', { id: t.id, unitId: target.id });
          close();
          S.board.tasks = S.board.tasks.filter(x => x.id !== t.id);
          closeTask();
          renderTasks();
          toast('Перенесено в «' + target.name + '» как ' + target.key + '-' + moved.num, {
            action: { label: 'Открыть', run: () => navigate({ unit: target.id, mode: 'board', task: moved.id }) },
          });
        },
      },
    ],
  });
}
