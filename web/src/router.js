/**
 * Маршруты (в hash — GitHub Pages не умеет отдавать index.html на любые пути):
 *   #/                       главная
 *   #/my                     мои задачи
 *   #/board                  старая «Моя доска» → «Мои задачи», вид «Доска»
 *   #/admin                  старый адрес — ведёт в «Настройки»
 *   #/analytics[/:tile]      аналитика (CEO и PM); плитка — список за цифрой
 *   #/app/:id                карточка приложения на весь экран
 *   #/settings[?tab=…]       настройки: личные и студия
 *   #/u/:unit[/overview|/apps|/list|/team|/settings][?task=:id] — вкладки юнита; без режима — доска
 *   #/u/:unit/t/:team[?task=:id] — доска команды в юните и кто чем занят
 */
import { S, me, isStaff, isSuper, myAccess, loadBoardView, freshFilters, ceoDefault, seesApps, seesReleases, ownTeamsOnly, LS, ANALYTICS_HIDDEN, TIMELINE_HIDDEN, fullCycle } from './state.js';
import { $, h, fill, icon, closeMenu, closeNav, showErr, setBack, skeleton } from './ui.js';
import { renderSidebar } from './views/sidebar.js';
import { renderHome } from './views/home.js';
import { renderMy } from './views/my.js';
import { renderApps, renderAppPage } from './views/apps.js';
import { renderBoardView, loadBoard, foldStages } from './views/board.js';
import { renderTimeline } from './views/timeline.js';
import { renderSettings } from './views/settings.js';
import { openTask, closePanel, peekTask } from './views/task.js';
import { perfScreen } from './perf.js';

/**
 * Редкие экраны (настройки, аналитика, режим разработчика, бэклог) — отдельными файлами: грузятся при первом заходе,
 * первая загрузка Tasks легче. Пока файл грузится — серые блоки; ушли на другой экран — старый не рисуем.
 */
const lazy = (load, name) => {
  let mod = null;
  const fn = (...args) => {
    if (mod) return mod[name](...args);
    const key = rendered;
    fill($('#main'), h('div', { class: 'page' }, skeleton()));
    // m пустой — файл не нашёлся после выкатки, страница уже перезагружается (main.js, vite:preloadError)
    load().then(m => { if (!m) return; mod = m; if (rendered === key) m[name](...args); }).catch(() => {
      if (rendered !== key) return;
      fill($('#main'), h('div', { class: 'page' }, h('div', { class: 'empty-state' },
        h('p', null, 'Не удалось загрузить экран. Проверьте интернет и обновите страницу.'),
        h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Обновить'))));
    });
  };
  /** Загрузить файл экрана заранее (без отрисовки): тогда первый показ — сразу, без серых блоков. */
  fn.preload = () => (mod ? Promise.resolve(mod) : load().then(m => { if (m) mod = m; return m; }));
  return fn;
};
const renderDev = lazy(() => import('./views/dev.js'), 'renderDev');
const renderPrefs = lazy(() => import('./views/prefs.js'), 'renderPrefs');
const renderAnalytics = lazy(() => import('./views/analytics.js'), 'renderAnalytics');
const renderBacklog = lazy(() => import('./views/backlog.js'), 'renderBacklog');
const renderInfoList = lazy(() => import('./views/infolist.js'), 'renderInfoList');
// главные экраны ролей и разделы, которые нужны не всем, — тоже отдельными файлами (главный экран своей роли грузится заранее, preloadHome)
const renderCeoHome = lazy(() => import('./views/ceo.js'), 'renderCeoHome');
const renderPmHome = lazy(() => import('./views/pm.js'), 'renderPmHome');
const renderRmHome = lazy(() => import('./views/rm.js'), 'renderRmHome');
const renderReady = lazy(() => import('./views/ready.js'), 'renderReady');
const renderRejects = lazy(() => import('./views/rejects.js'), 'renderRejects');
const renderAccounts = lazy(() => import('./views/accounts.js'), 'renderAccounts');
const renderMyBoard = lazy(() => import('./views/myboard.js'), 'renderMyBoard');
const renderUnitPage = lazy(() => import('./views/unitpage.js'), 'renderUnitPage');
const renderUnitTeam = lazy(() => import('./views/unitpage.js'), 'renderUnitTeam');

/** Файл главного экрана своей роли — заранее, пока идёт вход: первый экран рисуется сразу, без серых блоков. */
export function preloadHome() {
  const f = isSuper() ? renderCeoHome : myAccess() === 'moderator' ? renderPmHome : myAccess() === 'rm' ? renderRmHome : null;
  return f ? f.preload().catch(() => null) : Promise.resolve();
}

let rendered = null;
export const currentView = () => rendered;
let renderedF = '';

export function parseLocation() {
  const [rawPath, query] = location.hash.replace(/^#/, '').split('?');
  const path = (rawPath || '/').replace(/\/+$/, '') || '/';
  const task = new URLSearchParams(query || '').get('task');
  const f = new URLSearchParams(query || '').get('f');  // что хотели увидеть: late | open | working
  if (path === '/my') return { view: 'my' };
  if (path === '/board') return { view: 'myboard' };
  if (path === '/apps') return { view: 'apps' };
  const ap = /^\/app\/([\w-]+)$/.exec(path);
  if (ap) return { view: 'app', id: ap[1] };
  if (path === '/dev') return { view: 'dev' };
  if (path === '/releases') return { view: 'releases' };
  if (path === '/ready') return { view: 'ready' };
  if (path === '/rejects') return { view: 'rejects' };
  if (path === '/accounts') return { view: 'accounts' };
  if (path === '/backlog') return { view: 'backlog' };
  if (path === '/info') return { view: 'infolist' };
  if (path === '/analytics') return { view: 'analytics' };
  const an = /^\/analytics\/(apps|work|late|shipped|stale)$/.exec(path);
  if (an) return { view: 'analytics', tile: an[1] };
  // панель админа переехала в «Настройки → Студия»
  if (path === '/settings' || path === '/admin') return { view: 'settings', tab: new URLSearchParams(query || '').get('tab') || '' };
  const t = /^\/u\/([\w-]+)\/t\/([\w-]+)$/.exec(path);
  if (t) return { unit: t[1], mode: 'board', team: t[2], task: task || null };
  const m = /^\/u\/([\w-]+)(?:\/(list|settings|overview|apps|team|timeline|cycle))?$/.exec(path);
  if (m) return { unit: m[1], mode: m[2] || 'board', task: task || null, f: f || null };
  return { view: 'home' };
}

export function routeUrl(r) {
  if (r.unit) {
    const q = [r.task && 'task=' + encodeURIComponent(r.task), r.f && 'f=' + encodeURIComponent(r.f)].filter(Boolean).join('&');
    return '#/u/' + r.unit + (r.team ? '/t/' + r.team : r.mode && r.mode !== 'board' ? '/' + r.mode : '') + (q ? '?' + q : '');
  }
  if (r.view === 'settings' || r.view === 'admin') return '#/settings' + (r.tab ? '?tab=' + r.tab : '');
  if (r.view === 'app') return '#/app/' + r.id;
  return r.view === 'releases' ? '#/releases' : r.view === 'my' ? '#/my' : r.view === 'myboard' ? '#/board' : r.view === 'apps' ? '#/apps' : r.view === 'dev' ? '#/dev' : r.view === 'ready' ? '#/ready' : r.view === 'rejects' ? '#/rejects' : r.view === 'accounts' ? '#/accounts' : r.view === 'backlog' ? '#/backlog' : r.view === 'infolist' ? '#/info' : r.view === 'analytics' ? '#/analytics' + (r.tile ? '/' + r.tile : '') : '#/';
}

// Внутренние экраны (карточка приложения, плитка аналитики, настройки): запоминаем, откуда в них зашли.
// Откуда — в history.state, поэтому «Назад» работает и после перезагрузки; цепочка вложенная (плитка → приложение → …).
let curFrom = (history.state && history.state.from) || null;
const LABELS = { releases: 'Релизы', home: 'Дашборд', apps: 'Приложения', analytics: 'Аналитика', ready: 'Сводка', rejects: 'Реджекты', accounts: 'Аккаунты', backlog: 'Бэклог', infolist: 'Инфо-лист', my: 'Мои задачи', myboard: 'Моя доска', settings: 'Настройки' };
const isDetail = r => !r.unit && (r.view === 'app' || r.view === 'settings' || r.view === 'admin' || (r.view === 'analytics' && !!r.tile));
const homeRoute = () => ({ view: 'home' });

export function navigate(r, { replace = false, back = false } = {}) {
  if (r.unit && !r.mode) r = { ...r, mode: 'board' };
  // карточка задачи на доске команды открывается поверх неё же: команда из адреса не теряется
  const cur0 = S.route;
  if (r.task && !('team' in r) && cur0 && cur0.team && cur0.unit === r.unit && r.mode === 'board') r = { ...r, team: cur0.team };
  let from = r.from || null;
  if (r.from) { r = { ...r }; delete r.from; }
  else if (isDetail(r) && !back) {
    const cur = S.route;
    if (cur && cur.view === r.view && r.view !== 'app') from = curFrom;  // вкладки настроек и плитки аналитики — один уровень, «откуда» не копится
    else if (cur && routeUrl(cur) !== routeUrl(r)) from = isDetail(cur) ? { ...cur, ...(curFrom ? { from: curFrom } : {}) } : { ...cur };
    else from = curFrom;  // тот же экран (замена адреса) — «откуда» не меняется
  }
  curFrom = from;
  S.route = r;
  history[replace ? 'replaceState' : 'pushState']({ from }, '', routeUrl(r));
  render();
}

/** Раздел сайдбара, к которому относится экран: внутренний экран остаётся в разделе, откуда в него зашли. */
export function sectionRoute(r = S.route) {
  // приложение открыли из приложения (и так далее) — идём по цепочке «откуда» (from вложен), а не по одному и тому же curFrom:
  // раньше sectionRoute(curFrom) с curFrom = приложение звал сам себя бесконечно (Maximum call stack, #/app/… из #/app/…)
  let x = r, up = curFrom;
  for (let i = 0; x && !x.unit && x.view === 'app'; i++) {
    if (!up || i > 20) return { view: 'apps' };
    x = up;
    up = up.from || null;
  }
  if (x.unit) return x;
  if (x.view === 'analytics' && x.tile) return { view: 'analytics' };
  return x;
}

const routeLabel = f => {
  if (f.unit) return (S.units.find(x => x.id === f.unit) || {}).name || 'Юнит';
  if (f.view === 'app') { const a = (S.apps || []).find(x => x.id === f.id); return (a && a.name) || 'Приложение'; }
  if (f.view === 'home' && myAccess() === 'rm') return 'Релизы';
  if (f.view === 'analytics' && f.tile) return 'Аналитика';
  return LABELS[f.view] || 'Назад';
};

/**
 * «Назад» — только с внутреннего экрана: приложение, плитка аналитики, настройки. Ведёт туда, откуда зашли (в том числе на нужную вкладку юнита, с фильтром).
 * Разделы сайдбара и вкладки юнита переключаются сами, кнопка там не нужна. null — кнопки нет.
 */
export function navParent(r = S.route) {
  if (r.unit || !isDetail(r)) return null;
  const from = curFrom || (r.view === 'app' ? { view: 'apps' } : r.view === 'analytics' ? { view: 'analytics' } : homeRoute());
  return { route: from, label: routeLabel(from) };
}

setBack(() => {
  const up = navParent();
  return up && h('button', { class: 'icon-btn back-btn', title: 'Назад: ' + up.label, 'aria-label': 'Назад: ' + up.label, onclick: () => navigate(up.route, { back: true }) }, icon('back', 18));
});

/** Ссылка, которая работает и как обычная (новая вкладка по ⌘/Ctrl-клику), и как SPA-переход. */
export function link(route, attrs, ...kids) {
  return h('a', {
    ...attrs,
    href: routeUrl(route),
    onclick: e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      e.preventDefault();
      if (attrs && attrs.onclick) attrs.onclick(e);
      navigate(route);
    },
  }, ...kids);
}

/**
 * Ссылка на задачу: по клику открывает карточку поверх текущей страницы (без перехода на доску),
 * ⌘/Ctrl-клик — в новой вкладке.
 */
export function taskLink(unitId, taskId, attrs, ...kids) {
  return h('a', {
    ...attrs,
    href: routeUrl({ unit: unitId, mode: 'board', task: taskId }),
    onclick: e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      e.preventDefault();
      peekTask(unitId, taskId);
    },
  }, ...kids);
}

/** Принудительно перерисовать текущий экран (после смены людей, темы и т.п.). */
export function rerender() {
  rendered = null;
  render();
}

export async function render() {
  const r = S.route;
  // замер скорости (?perf=1): новый экран — с этого перехода
  perfScreen(r.unit ? `Юнит ${(S.units.find(u => u.id === r.unit) || {}).name || ''} · ${r.mode || 'board'}${r.task ? ' + карточка' : ''}` : (LABELS[r.view] || r.view) + (r.tab ? ' · ' + r.tab : ''));
  closeMenu();
  closeNav();
  renderSidebar();

  // CEO в режиме Default: дашборд, приложения и страницы юнитов — личные доски и «мои задачи» не показываем; задача — поверх
  // настройки юнита открываются и в «Обзоре»: CEO меняет ревьюеров, колонки и картинку, не переключая режим
  // «Моя доска» объединена с «Моими задачами»: старая ссылка — тот же раздел, вид «Доска»
  if (r.view === 'myboard') {
    LS.set('myView2', 'board');
    navigate({ view: 'my' }, { replace: true });
    return;
  }
  if (!r.unit) {
    closePanel();
    S.board = null;
    if (r.view === 'analytics' && (!isSuper() || ANALYTICS_HIDDEN)) return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'ready' && (!isStaff() || ceoDefault())) return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'releases' && myAccess() === 'rm') return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'releases' && !seesReleases()) return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'rejects' && !isSuper() && myAccess() !== 'rm') return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'accounts' && !isSuper() && myAccess() !== 'rm') return navigate({ view: 'home' }, { replace: true });
    if (r.view === 'backlog' && !isSuper()) return navigate({ view: 'home' }, { replace: true });
    if ((r.view === 'apps' || r.view === 'app') && !seesApps()) return navigate({ view: 'home' }, { replace: true });
    const view = r.view;
    const key = view === 'app' ? 'app:' + r.id : view === 'analytics' ? 'analytics:' + (r.tile || '') : ['releases', 'my', 'myboard', 'apps', 'dev', 'ready', 'rejects', 'accounts', 'backlog', 'infolist'].includes(view) ? view : view === 'settings' ? 'settings:' + (r.tab || '') : 'home';
    if (rendered !== key) {
      rendered = key;
      document.title = ({ releases: 'Релизы', my: 'Мои задачи', myboard: 'Моя доска', settings: 'Настройки', analytics: 'Аналитика', apps: 'Приложения', ready: 'Сводка', rejects: 'Реджекты', accounts: 'Аккаунты', backlog: 'Бэклог', infolist: 'Инфо-лист', dev: 'Режим разработчика' }[view] || (isStaff() ? 'Дашборд' : myAccess() === 'rm' ? 'Релизы' : 'Главная')) + ' · Tasks';
      if (view === 'releases') renderRmHome(); else if (view === 'my') renderMy(); else if (view === 'myboard') renderMyBoard(); else if (view === 'apps') renderApps(); else if (view === 'app') renderAppPage(r.id); else if (view === 'dev') renderDev(); else if (view === 'ready') renderReady(); else if (view === 'rejects') renderRejects(); else if (view === 'accounts') renderAccounts(); else if (view === 'backlog') renderBacklog(); else if (view === 'infolist') renderInfoList();
      else if (view === 'settings') renderPrefs(r.tab || ''); else if (view === 'analytics') renderAnalytics(r.tile);
      else if (isSuper()) renderCeoHome(); else if (myAccess() === 'moderator') renderPmHome(); else if (myAccess() === 'rm') renderRmHome(); else renderHome();
    }
    return;
  }

  if (r.mode === 'timeline' && TIMELINE_HIDDEN) return navigate({ ...r, mode: 'board' }, { replace: true });
  // полная доска — только экранам задач (доска, список, таймлайн) и ссылке на задачу; остальным вкладкам юнита — лёгкая
  const needFull = ['board', 'list', 'timeline', 'cycle'].includes(r.mode) || !!r.task;
  if (!S.board || S.board.unit.id !== r.unit || S.board.partial || (needFull && S.board.lite) || (S.board.foldDone && !foldStages())) {
    rendered = 'loading';
    closePanel();
    loadBoardView(r.unit); // фильтры и дорожки этой доски — как оставили
    fill($('#main'), h('div', { class: 'page' }, skeleton()));
    try {
      await loadBoard(r.unit, r.task, { lite: !needFull });
    } catch (e) {
      showErr(e.code === 'NOT_FOUND' ? new Error('Юнит не найден — возможно, его удалили') : e);
      return navigate({ view: 'home' }, { replace: true });
    }
    if (S.route !== r) return;
    renderSidebar();
  }

  if (r.mode === 'settings' && !isStaff()) return navigate({ unit: r.unit, mode: 'board' }, { replace: true });
  if (['overview', 'apps'].includes(r.mode) && !seesApps()) return navigate({ unit: r.unit, mode: 'board' }, { replace: true });
  // MVP: обзора нет — «Задачи» главные; вида «Цикл» больше нет (владелец: всё — на доске по макету B01)
  if ((r.mode === 'overview' && fullCycle(S.board.unit)) || r.mode === 'cycle') return navigate({ unit: r.unit, mode: 'board' }, { replace: true });
  if (ownTeamsOnly() && (r.mode === 'team' || (r.team && myAccess() === 'member') || (r.team && !((me() || {}).teamIds || []).includes(r.team)))) return navigate({ unit: r.unit, mode: 'board' }, { replace: true });
  const key = r.mode + ':' + r.unit + (r.team ? ':' + r.team : '');
  const fkey = r.f || '';  // фильтр из адреса не входит в ключ экрана (по ключу экраны сверяют, что страница не устарела)
  if (rendered !== key || renderedF !== fkey) {
    rendered = key;
    renderedF = fkey;
    if (r.f) applyRouteFilter(r);
    document.title = S.board.unit.name + ' · Tasks';
    if (r.mode === 'settings') renderSettings(); else if (r.mode === 'overview') renderUnitPage();
    else if (r.mode === 'apps') renderApps({ unitId: r.unit }); else if (r.mode === 'team') renderUnitTeam(); else if (r.mode === 'timeline') renderTimeline(); else renderBoardView();
  }
  if (r.task && ['board', 'list', 'timeline', 'cycle'].includes(r.mode)) {
    if (S.panelTaskId !== r.task) openTask(r.task);
  } else {
    closePanel();
  }
}

/** Переход с плитки («Просрочено», «Открытых задач», «В работе») открывает экран уже с нужным фильтром. */
function applyRouteFilter(r) {
  if (r.mode === 'list' || r.mode === 'board') {
    S.filters = freshFilters();
    if (r.f === 'late') S.filters.overdue = true;
    if (r.f === 'open') S.filters.open = true;
    S.fbMore = true;  // фильтры спрятаны под «Ещё фильтры» — раскрываем, чтобы чип был виден
  }
  if (r.mode === 'apps') S.appsHint = r.f;
}

const onLocation = () => {
  if (!S.started) return; // приложение ещё загружается: первый показ сделает main.js по текущему адресу
  const next = parseLocation();
  curFrom = (history.state && history.state.from) || null;
  if (routeUrl(next) === routeUrl(S.route)) return;
  S.route = next;
  render();
};
window.addEventListener('popstate', onLocation);
window.addEventListener('hashchange', onLocation);
