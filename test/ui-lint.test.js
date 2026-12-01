// Статические проверки интерфейса на повторяющиеся ошибки дизайна (rules.md, раздел «Никогда»).
// Грубые, по тексту файлов: если правило нарушено осознанно, добавьте на строку комментарий «ui-lint-ok: почему».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const VIEWS = fs.readdirSync(new URL('../web/src/views/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => 'web/src/views/' + f);
const lineOf = (src, i) => src.slice(0, i).split('\n').length;
/** Комментарии вычищены, переводы строк сохранены (номера строк совпадают). */
const noCssComments = s => s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
/** Строки кода без комментариев «//» и «*» (JSDoc), с номерами. */
const codeLines = src => src.split('\n').map((text, i) => ({ n: i + 1, text })).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l.text) && !l.text.includes('ui-lint-ok'))
  .map(l => ({ ...l, text: l.text.replace(/\s\/\/.*$/, '') }));

test('«Никогда» 10: на наведении у карточек и строк нет тени и подчёркивания (только курсор-рука)', () => {
  const bad = [];
  // оверлеи (меню, всплывающие) — не карточки и не строки
  const OVERLAY = /\.(menu|toast|mention-pop|palette|modal|panel)\b/;
  // строки и плитки — там, где подчёркивание имени тоже запрещено; ссылки (a, .link-btn, *-link) подчёркивать можно
  const ROWLIKE = /(row|task|card|tile|\.cs\b|att-|feed-|sc-app)/;
  for (const f of ['web/src/ds.css', 'web/src/styles.css']) {
    const css = noCssComments(read(f));
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, ' ');
      if (!sel.includes(':hover') || OVERLAY.test(sel)) continue;
      const body = m[2];
      const sh = (body.match(/box-shadow\s*:\s*([^;]+)/) || [])[1];
      // внутренняя полоса приоритета (inset) — не тень; запрещена внешняя тень
      const outer = sh && sh.trim() !== 'none' && sh.split(/,(?![^(]*\))/).some(p => !/\binset\b/.test(p) && p.trim() !== 'none');
      const under = /text-decoration[^;]*underline/.test(body) && sel.split(',').some(s => s.includes(':hover') && ROWLIKE.test(s));
      if (outer || under) bad.push(`${f}:${lineOf(css, m.index + m[0].indexOf(m[1].trim()))} ${sel.slice(0, 80)} — ${outer ? 'тень' : 'подчёркивание'}`);
    }
  }
  assert.deepEqual(bad, [], 'Уберите тень / подчёркивание на :hover (оставьте cursor: pointer):\n' + bad.join('\n'));
});

test('«Никогда» 12: на дашбордах нет «Показать ещё» — 5 строк и «Показать все · N»', () => {
  // доски, списки приложений и ленты с подгрузкой — не дашборды; «Новое для вас» — «Ещё» (исключение)
  const DASH = ['home', 'ceo', 'pm', 'rm', 'employee'].map(n => `web/src/views/${n}.js`);
  const bad = [];
  for (const f of DASH) for (const l of codeLines(read(f))) if (/Показать ещё/.test(l.text)) bad.push(`${f}:${l.n}`);
  assert.deepEqual(bad, [], 'Блок дашборда: 5 строк и «Показать все · N» (окно со всем списком):\n' + bad.join('\n'));
});

test('Слова «В сторе» в интерфейсе нет — только App Store с иконкой', () => {
  const bad = [];
  for (const f of [...VIEWS, 'web/src/ui.js']) {
    for (const l of codeLines(read(f))) if (/(['"`])[^'"`\n]*В сторе[^'"`\n]*\1/.test(l.text)) bad.push(`${f}:${l.n}`);
  }
  assert.deepEqual(bad, [], 'Замените «В сторе» на App Store (с иконкой стора):\n' + bad.join('\n'));
});

test('«Никогда» 17: нет кнопок «вверх/вниз» для порядка — только перетаскивание за grip', () => {
  const RE = /title:\s*['"](Вверх|Вниз|Выше|Ниже)['"]|['"](Вверх|Вниз|Выше|Ниже)['"]\s*\)|\bmove(Up|Down)\b|icon\(['"](arrow-up|arrow-down|angle-up|angle-down)['"]/;
  const bad = [];
  for (const f of [...VIEWS, 'web/src/ui.js']) for (const l of codeLines(read(f))) if (RE.test(l.text)) bad.push(`${f}:${l.n}`);
  assert.deepEqual(bad, [], 'Порядок меняется перетаскиванием за grip (Sortable, forceFallback):\n' + bad.join('\n'));
});
