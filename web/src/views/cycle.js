/**
 * Обзор юнита MVP — доска по циклу (решение владельца 2026-12-01): колонки — этапы жизненного цикла
 * (Бэклог → To do → Design → … → Release → Ревью Apple → В сторе), карточки — приложения в колонке своего текущего этапа.
 * Число — в шапке колонки. Клик по карточке — карточка запроса / приложения поверх страницы, со страницы ничего не уводит.
 */
import { S, personById, todayStr, appStatusById } from '../state.js';
import { h, fill, avatar, emptyBlock, skeleton } from '../ui.js';
import { DEPT_EN } from '../naming.js';
import { peekTask } from './task.js';
import { openAppCard, appIcon } from './apps.js';

// этапы флоу по порядку (параллельные — в порядке, в котором их видно в запросе)
const STEPS = ['design', 'art', 'ios', 'qa', 'integr', 'meta', 'store', 'retext', 'l10n', 'account', 'release'];
const STEP_NAME = k => DEPT_EN[k] || k;
const PAGE = 12; // карточек в колонке сразу; остальные — «Показать все · N»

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
      out.push({ col: live ? 'store' : 'idle', app: a });
    }
  }
  return out;
}

export function renderCycleBoard(box, data) {
  const { apps, ideas } = data;
  const placed = placeApps(apps);
  const backlog = ideas.filter(i => !i.requestId && i.status !== 'taken');
  const cols = [
    { id: 'backlog', name: 'Backlog', items: backlog.map(i => ({ idea: i })) },
    { id: 'todo', name: 'To do' },
    ...STEPS.map(k => ({ id: k, name: STEP_NAME(k) })),
    { id: 'apple', name: 'Ревью Apple' },
    { id: 'store', name: 'В сторе' },
    { id: 'idle', name: 'Без работы', hideEmpty: true },
  ].map(c => ({ ...c, items: c.items || placed.filter(x => x.col === c.id) }))
    .filter(c => !(c.hideEmpty && !c.items.length));
  const today = todayStr();
  const open = new Set();

  const card = x => {
    if (x.idea) {
      return h('div', { class: 'card cy-card cy-idea', title: x.idea.description || x.idea.title },
        h('div', { class: 'cy-title' }, x.idea.title),
        h('div', { class: 'cy-meta muted' }, x.idea.kind === 'update' ? 'Идея апдейта' : 'Идея нового приложения'));
    }
    const { app, request, stage } = x;
    const who = stage ? personById(stage.assigneeId) : request ? personById(request.assigneeId) : null;
    const due = stage ? stage.dueDate : request ? request.dueDate : '';
    const late = !!due && due < today;
    return h('button', {
      class: 'card cy-card',
      onclick: () => (request ? peekTask(request.unitId, stage ? stage.id : request.id) : openAppCard(app, () => S.cycleReload && S.cycleReload())),
    },
    h('div', { class: 'cy-app' }, appIcon(app, 'xs'), h('span', { class: 'cy-title' }, app.name)),
    request && h('div', { class: 'cy-meta muted', title: x.type + (x.also.length ? ' · параллельно: ' + x.also.join(', ') : '') }, x.type, x.also.length > 0 && h('span', { class: 'cy-also' }, ' · ещё ' + x.also.join(', '))),
    (who || due) && h('div', { class: 'cy-foot' },
      due ? h('span', { class: 'cy-due' + (late ? ' late' : '') }, due.split('-').reverse().slice(0, 2).join('.')) : h('span'),
      who && avatar(who, 'sm')));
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
