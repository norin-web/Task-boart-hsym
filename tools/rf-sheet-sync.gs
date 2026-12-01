/**
 * Google-таблица «[RF] - Work Process» → Task Manager (юнит RF). Таблица главнее.
 * Вставить: Расширения → Apps Script → заменить код этим файлом → Сохранить.
 * Настройки: Apps Script → Настройки проекта (шестерёнка) → Свойства скрипта:
 *   TM_URL — адрес функции: https://<проект>.supabase.co/functions/v1/rf-sheet-sync
 *   TM_KEY — секретный ключ (тот же, что RF_SHEET_KEY в Supabase → Edge Functions → Secrets)
 * Меню «Task Manager» в таблице: проверить без изменений, синхронизировать сейчас, включить/выключить автосинхронизацию.
 * Отчёт — на листе «TM Sync».
 * Ключ TM_KEY видят все редакторы таблицы: сменился редактор — выпустите новый ключ (и в Supabase, и здесь).
 */

var SHEET = 'Dashboard';     // лист с приложениями
var REPORT = 'TM Sync';      // лист отчёта
// колонки по заголовкам (строка, где в первой колонке «AppName»)
var COLS = { name: 'AppName', figma: 'Figma', drive: 'Google Drive', meta: 'Metadata [Link]', development: 'Development', status: 'Status' };

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Task Manager')
    .addItem('Проверить (без изменений)', 'checkTm')
    .addItem('Синхронизировать сейчас', 'syncTm')
    .addSeparator()
    .addItem('Включить автосинхронизацию (каждые 5 мин)', 'enableAutoSync')
    .addItem('Выключить автосинхронизацию', 'disableAutoSync')
    .addToUi();
}

function checkTm() { run_(true, true); }
function syncTm() { run_(false, true); }
function autoSyncTm() { run_(false, false); }

function enableAutoSync() {
  disableAutoSync();
  ScriptApp.newTrigger('autoSyncTm').timeBased().everyMinutes(5).create();
  SpreadsheetApp.getActive().toast('Автосинхронизация включена: каждые 5 минут', 'Task Manager');
}
function disableAutoSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'autoSyncTm') ScriptApp.deleteTrigger(t); });
}

/** Ссылка из ячейки: гиперссылка (вся ячейка или кусок текста), формула HYPERLINK или сам текст-ссылка. */
function link_(rich, formula, text) {
  if (rich) {
    var u = rich.getLinkUrl();
    if (u) return u;
    var runs = rich.getRuns();
    for (var i = 0; i < runs.length; i++) if (runs[i].getLinkUrl()) return runs[i].getLinkUrl();
  }
  var m = /HYPERLINK\(\s*"([^"]+)"/i.exec(formula || '');
  if (m) return m[1];
  text = String(text || '').trim();
  return /^https?:\/\//i.test(text) ? text : '';
}

function readRows_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET);
  if (!sh) throw new Error('Нет листа «' + SHEET + '»');
  var range = sh.getDataRange();
  var values = range.getDisplayValues(), rich = range.getRichTextValues(), formulas = range.getFormulas();
  var head = -1;
  for (var r = 0; r < values.length; r++) if (String(values[r][0]).trim() === COLS.name) { head = r; break; }
  if (head < 0) throw new Error('Не нашёл строку заголовков (первая колонка «' + COLS.name + '»)');
  var idx = {};
  for (var k in COLS) {
    idx[k] = values[head].map(function (x) { return String(x).trim(); }).indexOf(COLS[k]);
    if (idx[k] < 0) throw new Error('Нет колонки «' + COLS[k] + '»');
  }
  var rows = [];
  for (var i = head + 1; i < values.length; i++) {
    var v = values[i];
    var cell = function (k) { return String(v[idx[k]] || '').trim(); };
    var ln = function (k) { return link_(rich[i][idx[k]], formulas[i][idx[k]], v[idx[k]]); };
    rows.push({ name: cell('name'), status: cell('status'), development: cell('development'), figma: ln('figma'), drive: ln('drive'), meta: ln('meta') });
  }
  return rows;
}

function run_(dry, loud) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('TM_URL'), key = props.getProperty('TM_KEY');
  if (!url || !key) throw new Error('Заполните TM_URL и TM_KEY в свойствах скрипта');
  var res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-sync-key': key },
    payload: JSON.stringify({ rows: readRows_(), dry: dry }),
  });
  var data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) { data = { error: res.getContentText().slice(0, 300) }; }
  if (res.getResponseCode() !== 200 || data.error) {
    report_({ error: data.error || ('HTTP ' + res.getResponseCode()) }, dry);
    if (loud) SpreadsheetApp.getUi().alert('Task Manager: ' + (data.error || ('HTTP ' + res.getResponseCode())));
    return;
  }
  // автозапуск без изменений — отчёт не перерисовываем
  if (!loud && !data.changes.length) return;
  report_(data, dry);
  if (loud) SpreadsheetApp.getActive().toast((dry ? 'Будет изменено: ' : 'Изменено: ') + data.changes.length + ' · не найдено в ТМ: ' + data.unmatched.length, 'Task Manager', 8);
}

function report_(d, dry) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(REPORT) || ss.insertSheet(REPORT);
  sh.clear();
  var out = [[(dry ? 'Проверка (без изменений)' : 'Синхронизация') + ' · ' + new Date().toLocaleString('ru-RU'), '', '', '']];
  if (d.error) { out.push(['Ошибка', "'" + String(d.error), '', '']); sh.getRange(1, 1, out.length, 4).setValues(out); return; }
  out.push(['Строк в таблице: ' + d.rows + ' · найдено в ТМ: ' + d.apps, '', '', '']);
  out.push(['', '', '', '']);
  out.push([dry ? 'Что изменится' : 'Что изменено', 'Что', 'Было', 'Стало']);
  d.changes.forEach(function (c) { out.push([c.app, c.what, c.from, c.to]); });
  if (!d.changes.length) out.push(['— ничего', '', '', '']);
  var list = function (title, items, fmt) {
    out.push(['', '', '', '']);
    out.push([title + ' · ' + items.length, '', '', '']);
    items.forEach(function (x) { out.push(fmt(x)); });
  };
  list('Нет в Task Manager (название не совпало)', d.unmatched, function (x) { return [x, '', '', '']; });
  list('Нет разложенного запроса — этапы не двигали', d.noRequest, function (x) { return [x.app, 'по таблице: ' + x.place, '', '']; });
  list('В Task Manager дальше, чем в таблице — назад не откатывали', d.aheadInTm, function (x) { return [x.app, 'по таблице: ' + x.sheet, 'закрыто в ТМ: ' + x.done.join(', '), '']; });
  list('Непонятный статус', d.unknownStatus, function (x) { return [x.app, x.status, '', '']; });
  // текст, начинающийся с = + - @, не должен стать формулой
  out = out.map(function (row) { return row.map(function (x) { x = String(x == null ? '' : x); return /^[=+\-@]/.test(x) ? "'" + x : x; }); });
  sh.getRange(1, 1, out.length, 4).setValues(out);
  sh.getRange(1, 1).setFontWeight('bold');
  sh.autoResizeColumns(1, 4);
}
