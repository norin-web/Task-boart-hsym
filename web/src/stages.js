import { deptName } from './naming.js';

/** Сравнение этапов по названию: регистр и лишние пробелы не важны. */
const norm = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Что можно добавить в разложенный запрос («Изменить этапы» → «Добавить этап»).
 * Порядок: флоу своего типа (юнита, иначе студии), потом этапы New App (например, «Метаданные» в апдейт),
 * последней — «Интеграция» по умолчанию. Один этап — одна строка: одинаковые по ключу или названию склеиваются
 * (первым идёт свой флоу), уже добавленные в запрос — не предлагаются ни по ключу, ни по названию. Релиз из флоу не берётся:
 * пункт «Релиз» (шаг release) — последним и только если релиза в запросе нет.
 * Название сравниваем и как во флоу, и как в карточке этапа (deptName: «Интеграция» = integr = «Integration»).
 * flows — ответ getFlows; stages — этапы запроса [{ step, name }] (name — короткое название этапа).
 */
export function stageOptions(flows, type, stages) {
  const keys = new Set(), titles = new Set();
  for (const s of stages || []) { if (s.step) keys.add(s.step); if (s.name) titles.add(norm(s.name)); }
  const out = [];
  for (const x of [...((flows || {})[type] || []), ...((flows || {}).new_app || []), { key: 'integr', title: 'Интеграция' }]) {
    const names = [norm(x && x.title), norm(x && deptName(x.key, x.title))];
    if (!x || !x.key || x.release || keys.has(x.key) || names.some(n => titles.has(n))) continue;
    keys.add(x.key);
    names.forEach(n => titles.add(n));
    out.push({ key: x.key, title: x.title });
  }
  // релиз — только если запрос разложили без него (иначе передать в релиз нечем); добавляется последним
  if (!(stages || []).some(s => s.step === 'release' || norm(s.name) === 'release')) out.push({ key: 'release', title: 'Релиз' });
  return out;
}

/**
 * Описание этапа по ключу — в том же порядке, что и меню: флоу типа, New App юнита, потом флоу по умолчанию
 * (defaults — DEFAULT_FLOWS). Меню и addStage берут один и тот же вариант этапа (позиция, зависимости, чеклист).
 * Возвращает { flow, def } — flow нужен, чтобы найти, кто по флоу ждёт этот этап.
 */
export function stageDef(flows, defaults, type, key) {
  for (const flow of [(flows || {})[type], (flows || {}).new_app, (defaults || {})[type], (defaults || {}).new_app]) {
    const def = (flow || []).find(x => x.key === key);
    if (def) return { flow, def };
  }
  return null;
}
