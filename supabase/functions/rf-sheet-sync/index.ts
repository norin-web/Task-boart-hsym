// Supabase Edge Function «rf-sheet-sync»: Google-таблица «[RF] - Work Process - Dashboard» → юнит RF.
// Вызывает только скрипт в самой таблице (tools/rf-sheet-sync.gs) с секретным ключом в заголовке x-sync-key.
// Ключ задаётся в Supabase: Edge Functions → Secrets → RF_SHEET_KEY (в коде и в репозитории его нет).
// Тело: { rows: [{ name, status, development, figma, drive, meta }], dry: boolean } → отчёт rf_sheet_sync.
// Что именно меняется — в функции базы rf_sheet_sync (supabase/schema.sql).
// Проверку JWT у этой функции выключить (Dashboard: настройки функции → Verify JWT off; CLI: --no-verify-jwt):
// вызывает скрипт таблицы, вход в Supabase у него нет — защищает ключ x-sync-key.
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Сравнение без утечки по времени: длина и каждый символ. */
function sameKey(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const MAX_BODY = 1_000_000; // ~1 МБ: таблица RF — сотни строк

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = Deno.env.get('RF_SHEET_KEY') || '';
  if (secret.length < 24) return json({ error: 'Ключ RF_SHEET_KEY не задан в Secrets' }, 500);
  if (!sameKey(req.headers.get('x-sync-key') || '', secret)) return json({ error: 'Неверный ключ' }, 401);

  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return json({ error: 'Слишком большой запрос' }, 413);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: 'Слишком большой запрос' }, 413);
  let body: { rows?: unknown; dry?: unknown };
  try { body = JSON.parse(raw); } catch { return json({ error: 'Некорректный JSON' }, 400); }
  if (!Array.isArray(body.rows)) return json({ error: 'Нужен список rows' }, 400);
  const pick = (v: unknown) => (typeof v === 'string' ? v.slice(0, 1000) : '');
  // только нужные поля строки — остальное из таблицы в базу не уходит
  // deno-lint-ignore no-explicit-any
  const rows = body.rows.slice(0, 2000).map((r: any) => ({
    name: pick(r?.name), status: pick(r?.status), development: pick(r?.development),
    figma: pick(r?.figma), drive: pick(r?.drive), meta: pick(r?.meta),
  }));

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.rpc('rf_sheet_sync', { p_rows: rows, p_dry: body.dry !== false });
  if (error) return json({ error: error.message }, 400);
  return json(data);
});
