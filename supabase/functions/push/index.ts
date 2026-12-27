// Función "push" de Supabase: envía notificaciones al celular.
// - mode "send": la app avisa a ciertas personas (solo miembros registrados pueden usarla).
// - mode "daily": recordatorio de la noche antes (lo llama la tarea programada cada 30 minutos; envía una sola vez por día, a las 20:30 de Berlín; la de las 21:00 es reintento).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';

function secretKey(): string {
  // Proyectos nuevos usan SUPABASE_SECRET_KEYS; los anteriores, SUPABASE_SERVICE_ROLE_KEY.
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); const v = k.default || Object.values(k)[0]; if (v) return v as string; } catch (_) { /* sin claves nuevas */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
}
const SB = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), { auth: { persistSession: false } });
webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT')!, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

// iPhone/iPad: formato «declarativo» (iOS 18.4+): el sistema muestra el aviso directamente y se pide que NO sea silencioso.
// Los campos title/body/url de siempre van también, para los iPhone más viejos (los lee sw.js).
const ORIGIN = 'https://labores-berlin.pages.dev';
const isApple = (endpoint: string) => endpoint.includes('push.apple.com');
// deno-lint-ignore no-explicit-any
const payloadFor = (endpoint: string, title: string, body: string, url: string, actions?: any[], decl = false) =>
  JSON.stringify(decl && isApple(endpoint)
    ? { web_push: 8030, notification: { title, body, navigate: ORIGIN + (url.startsWith('/') ? url : '/'), silent: false, lang: 'es' }, title, body, url }
    : actions ? { title, body, url, actions } : { title, body, url });
// deno-lint-ignore no-explicit-any
async function sendTo(ids: string[], title: string, body: string, url = '/', actions?: any[], decl = true, errs?: string[]) {
  ids = [...new Set(ids)];
  if (!ids.length) return 0;
  const { data } = await SB.from('push_subs').select('endpoint,sub').in('person_id', ids);
  let sent = 0;
  for (const r of data ?? []) {
    try {
      await webpush.sendNotification(r.sub, payloadFor(r.endpoint, title, body, url, actions, decl), { TTL: 60 * 60 * 12, urgency: 'high' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      const msg = String((e as { body?: string }).body || (e as Error).message || e).slice(0, 300);
      console.error('push fallo', code, msg);
      errs?.push(`${code ?? '-'} ${msg}`);
      if (code === 404 || code === 410) await SB.from('push_subs').delete().eq('endpoint', r.endpoint);
    }
  }
  return sent;
}

// Nombre del puesto para ese día. Domingo con transmisión: no existen `pul` ni `*_pred` (devuelve ''),
// `*_intro` = saludo y preámbulo, `*_test` = testimonios y despedida (igual que slotsAt en app.js).
// deno-lint-ignore no-explicit-any
function lblFor(st: any, date: string, k: string): string {
  // deno-lint-ignore no-explicit-any
  const tr = new Date(date + 'T12:00:00Z').getUTCDay() === 0 && (st.trans || []).some((t: any) => t.date === date);
  if (!tr) return LBL[k] || k;
  if (k === 'pul' || /_pred$/.test(k)) return '';
  const lang = k.startsWith('de_') ? 'Alemán' : k.startsWith('en_') ? 'Inglés' : '';
  if (/_intro$/.test(k)) return `${lang} · saludo y preámbulo`;
  if (/_test$/.test(k)) return `${lang} · testimonios y despedida`;
  return LBL[k] || k;
}

// ---- recordatorio diario ----
const LBL: Record<string, string> = {
  pul: 'Púlpito', pul_ini: 'Púlpito (inicia)', pul_fin: 'Púlpito (finaliza)', predica: 'Predicación',
  sonido: 'Sonido', puerta: 'Puerta',
  de_intro: 'Alemán · introducción', de_pred: 'Alemán · predicación', de_test: 'Alemán · testimonios', de_eb: 'Alemán · estudio bíblico',
  en_intro: 'Inglés · introducción', en_pred: 'Inglés · predicación', en_test: 'Inglés · testimonios',
  ofr1: 'Recoger ofrendas', ofr2: 'Recoger ofrendas', ofr3: 'Recoger ofrendas', ofr4: 'Recoger ofrendas',
  ent: 'Entrega de ofrendas', mic1: 'Micrófonos', mic2: 'Micrófonos',
  grd1: 'Guardar ofrendas', grd2: 'Guardar ofrendas', grd3: 'Guardar ofrendas',
};
const SVC: Record<number, [string, string]> = {
  1: ['Alabanza', '18:30'], 2: ['Estudio bíblico', '18:30'], 3: ['Alabanza', '18:30'], 4: ['Enseñanza', '18:30'],
  5: ['Alabanza', '18:30'], 6: ['Estudio bíblico', '18:00'], 0: ['Enseñanza', '10:00'],
};
const DOW = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const ROLEAREA: Record<string, string> = {
  pulpito: 'pulpito', puerta: 'puerta', sonido: 'sonido', trad_de: 'trad', trad_en: 'trad',
  ofrendas: 'ofr', guardar: 'ofr', guardar_sup: 'ofr', microfonos: 'mic', entrega: 'ofr',
};
function berlin(d: Date) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value])) as Record<string, string>;
}
// deno-lint-ignore no-explicit-any
function invitees(st: any, m: any): string[] {
  // deno-lint-ignore no-explicit-any
  const people: any[] = (st.people || []).filter((p: any) => !p.deleted);
  if ((m.areas || []).includes('all')) return people.map((p) => p.id);
  return people.filter((p) => (p.roles || []).some((r: string) => (m.areas || []).includes(ROLEAREA[r])) || ((m.areas || []).includes('pulpito') && p.pastor)).map((p) => p.id);
}
// ---- disponibilidad del mes siguiente (día 15 se pide, día 20 se recuerda, día 23 se avisa al administrador) ----
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const AV = { hour: 10 };
// Fechas del pedido de disponibilidad en el mes (y, m 1-12): el plazo es el domingo que cierra la penúltima semana
// (la semana anterior a la que tiene el último día del mes); el pedido sale 7 días antes, el recordatorio 2 días antes
// y el aviso al admin el día siguiente. Igual que avDays() en app.js.
function avDays(y: number, m: number) {
  const last = new Date(Date.UTC(y, m, 0)), ld = last.getUTCDate(), wdMon = (last.getUTCDay() + 6) % 7;
  const deadline = ld - wdMon - 1;
  return { send: deadline - 7, remind: deadline - 2, deadline, close: deadline + 1 };
}
const once = async (key: string) => !(await SB.from('push_log').insert({ day: key })).error;
// Libera una clave de push_log para que la siguiente ejecución lo reintente.
const unlog = async (key: string) => { await SB.from('push_log').delete().eq('day', key); };
// Prepara un aviso tras gastar la clave: si devuelve null o falla, se libera la clave (no se pierde el aviso).
async function prep<T>(key: string, fn: () => Promise<T | null>): Promise<T | null> {
  try { const r = await fn(); if (r == null) await unlog(key); return r; } catch (e) { await unlog(key); throw e; }
}
const uid = () => Math.random().toString(36).slice(2, 9);
// deno-lint-ignore no-explicit-any
async function readState(): Promise<any | null> {
  const { data } = await SB.from('app_state').select('json').eq('id', 'main').maybeSingle();
  return data ? JSON.parse(data.json) : null;
}
// Ids que existen y no están borrados
// deno-lint-ignore no-explicit-any
const alive = (st: any) => new Set<string>((st.people || []).filter((x: any) => x && !x.deleted).map((x: any) => x.id));
// deno-lint-ignore no-explicit-any
async function editState(fn: (st: any) => void) {
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 150 * i));
    const { data } = await SB.from('app_state').select('json,version').eq('id', 'main').maybeSingle();
    if (!data) return null;
    const st = JSON.parse(data.json);
    fn(st);
    const out = JSON.stringify(st);
    if (out === data.json) return st; // sin cambios: no se escribe
    const { data: up } = await SB.from('app_state').update({ json: out, version: data.version + 1, updated_at: new Date().toISOString() })
      .eq('id', 'main').eq('version', data.version).select('version');
    if (up && up.length) return st;
  }
  return null;
}
// deno-lint-ignore no-explicit-any
const noPastor = (st: any, ids: string[]): string[] => ids.filter((i) => !((st.people || []).find((x: any) => x.id === i) || {}).pastor);
// deno-lint-ignore no-explicit-any
const servers = (st: any): string[] => (st.people || []).filter((x: any) => x.roles && x.roles.length).map((x: any) => x.id);
// Quienes deben enviar su disponibilidad (los de días fijos, `avFree`, no). Igual que avServers() en app.js.
// deno-lint-ignore no-explicit-any
const avServers = (st: any): string[] => (st.people || []).filter((x: any) => x.roles && x.roles.length && !x.avFree && !x.deleted).map((x: any) => x.id);
// deno-lint-ignore no-explicit-any
const addNotif = (st: any, to: string[], text: string, extra: Record<string, unknown> = {}) => { st.notifs = st.notifs || []; st.notifs.unshift({ id: uid(), ts: Date.now(), to, text, read: [], ...extra }); st.notifs = st.notifs.slice(0, 300); };
async function monthly() {
  const p = berlin(new Date());
  if (Number(p.hour) !== AV.hour) return { skipped: true };
  const day = Number(p.day), D = avDays(Number(p.year), Number(p.month));
  let y = Number(p.year), m = Number(p.month) + 1;
  if (m > 12) { m = 1; y++; }
  const ym = `${y}-${String(m).padStart(2, '0')}`, mes = MES[m - 1];
  const deadline = `${p.year}-${p.month}-${String(D.deadline).padStart(2, '0')}`;
  const fmtDl = `domingo ${D.deadline} de ${MES[Number(p.month) - 1]}`;
  if (day === D.send && await once(`av-send-${ym}`)) {
    let to: string[] = [];
    const st = await prep(`av-send-${ym}`, () => editState((st) => {
      st.avReqs = st.avReqs || {};
      if (st.avReqs[ym]) return;
      st.avReqs[ym] = { deadline, ts: Date.now(), done: {}, auto: true };
      to = avServers(st);
      const np = noPastor(st, to), ps = to.filter((i) => !np.includes(i));
      if (np.length) addNotif(st, np, `Marca los días que no puedes servir en ${mes}, antes del ${fmtDl}. Está arriba en Labores. Si no la envías, en ${mes} no se te asigna ninguna labor.`);
      if (ps.length) addNotif(st, ps, `Marca los días que no puedes servir en ${mes}, antes del ${fmtDl}. Está arriba en Labores.`);
    }));
    if (!st) return { error: 'sin datos', ym };
    if (to.length) await sendTo(to, `Disponibilidad de ${mes}`, `Marca los días que no puedes antes del ${fmtDl}.`, '/?go=disp');
    return { sent: 'pedido', ym };
  }
  if (day === D.remind && await once(`av-remind-${ym}`)) {
    let pend: string[] = [];
    const st = await prep(`av-remind-${ym}`, () => editState((st) => {
      const av = (st.avReqs || {})[ym];
      if (!av) return;
      pend = avServers(st).filter((i) => !(av.done && av.done[i]));
      const np = noPastor(st, pend), ps = pend.filter((i) => !np.includes(i));
      if (np.length) addNotif(st, np, `Todavía falta tu disponibilidad de ${mes}. Márcala en Labores antes del ${fmtDl}. Si no la envías, en ${mes} no se te asigna ninguna labor.`);
      if (ps.length) addNotif(st, ps, `Todavía falta tu disponibilidad de ${mes}. Márcala en Labores antes del ${fmtDl}.`);
    }));
    if (!st) return { error: 'sin datos', ym };
    const npS = noPastor(st, pend);
    if (npS.length) await sendTo(npS, `Falta tu disponibilidad de ${mes}`, `Márcala antes del ${fmtDl}. Si no la envías, no se te asigna nada ese mes.`, '/?go=disp');
    const psS = pend.filter((i) => !npS.includes(i));
    if (psS.length) await sendTo(psS, `Falta tu disponibilidad de ${mes}`, `Márcala antes del ${fmtDl}.`, '/?go=disp');
    return { sent: 'recordatorio', ym, n: pend.length };
  }
  if (day === D.close && await once(`av-close-${ym}`)) {
    let admins: string[] = [], txt = '';
    const st = await prep(`av-close-${ym}`, () => editState((st) => {
      const av = (st.avReqs || {})[ym];
      if (!av) return;
      // deno-lint-ignore no-explicit-any
      admins = (st.people || []).filter((x: any) => !x.deleted && ((x.admin && !x.kiosk) || x.pastor)).map((x: any) => x.id);
      const all = avServers(st), done = all.filter((i) => av.done && av.done[i]).length;
      txt = `Cerró la disponibilidad de ${mes}: ${done} de ${all.length} respondieron. Abre Horario para revisar el borrador y publicarlo.`;
      addNotif(st, admins, txt);
    }));
    if (!st) return { error: 'sin datos', ym };
    if (admins.length) await sendTo(admins, `Disponibilidad de ${mes} cerrada`, txt, '/?go=hor');
    return { sent: 'cierre', ym };
  }
  return { skipped: true, day };
}

// ---- recordatorios al pastor: fichas de la semana (lun–mié, 8:00) y transmisión del domingo (vie, 15:00; sáb 15:00 si no respondió) ----
// deno-lint-ignore no-explicit-any
function teachMapS(st: any): Record<string, any> {
  // deno-lint-ignore no-explicit-any
  const m: Record<string, any> = {}; const ts: any[] = st.teachings || []; const tr: any[] = st.trans || [];
  if (!st.teachStart) return m;
  // Igual que en la app: las enseñanzas fijas (pin) se quedan en su fecha; las demás llenan las fechas libres en orden.
  const fixed = new Set<string>();
  for (const t of ts) {
    if (!t.pin || t.pin < st.teachStart || m[t.pin] || tr.some((x) => x.date === t.pin)) continue;
    const wd = new Date(t.pin + 'T12:00:00Z').getUTCDay();
    if (wd === 4 || wd === 0) { m[t.pin] = t; fixed.add(t.id); }
  }
  const rest = ts.filter((t) => !fixed.has(t.id));
  const d = new Date(st.teachStart + 'T12:00:00Z'); let i = 0, g = 0;
  while (i < rest.length && g < 2000) {
    const s = d.toISOString().slice(0, 10), w = d.getUTCDay();
    if ((w === 4 || w === 0) && !tr.some((t) => t.date === s) && !m[s]) { m[s] = rest[i]; i++; }
    d.setUTCDate(d.getUTCDate() + 1); g++;
  }
  return m;
}
const plusDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtD = (iso: string) => { const d = new Date(iso + 'T12:00:00Z'); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()}`; };
async function pastorReminders() {
  const p = berlin(new Date());
  const today = `${p.year}-${p.month}-${p.day}`;
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  if (![1, 2, 3, 5, 6].includes(dow)) return { skipped: true, dow };
  // Fichas: lun–mié a las 8:00. Transmisión: viernes a las 15:00 (y sábado a las 15:00 si aún no respondió).
  if (Number(p.hour) !== (dow >= 5 ? 15 : 8)) return { skipped: true };
  const { data } = await SB.from('app_state').select('json').eq('id', 'main').maybeSingle();
  if (!data) return { error: 'sin datos' };
  const st = JSON.parse(data.json);
  // deno-lint-ignore no-explicit-any
  const pastors: string[] = (st.people || []).filter((x: any) => x.pastor && !x.deleted).map((x: any) => x.id);
  if (!pastors.length) return { skipped: true, noPastor: true };
  const lines: string[] = [];
  let title = '';
  if (dow >= 1 && dow <= 3) {
    // Jueves y domingo de esta semana
    const thu = plusDays(today, 4 - dow), sun = plusDays(today, 7 - dow);
    const tm = teachMapS(st);
    for (const d of [thu, sun]) {
      // deno-lint-ignore no-explicit-any
      if ((st.trans || []).some((t: any) => t.date === d)) continue;
      const t = tm[d];
      if (!t) { lines.push(`${fmtD(d)}: falta cargar la enseñanza`); continue; }
      const davidPreaches = Object.keys((st.schedules?.[d.slice(0, 7)] || {})[d] || {}).includes('predica');
      const need = ['alemán', 'inglés'];
      const miss = need.filter((l) => !(l === 'alemán' ? t.linkDe : t.linkEn));
      if (miss.length && !davidPreaches) lines.push(`${fmtD(d)} («${t.title}»): falta el enlace de la ficha en ${miss.join(' y ')}`);
    }
    // deno-lint-ignore no-explicit-any
    for (const l of (st.leipzig || []) as any[]) {
      if (!l.date || l.date < today || l.date > plusDays(today, 7 - dow)) continue;
      const miss = [!l.teaching && 'el título', !l.linkDe && 'el enlace en alemán', !l.linkEn && 'el enlace en inglés'].filter(Boolean);
      if (miss.length) lines.push(`Leipzig ${fmtD(l.date)}: falta ${miss.join(', ')}`);
    }
    title = 'Fichas de esta semana';
  } else {
    const sun = plusDays(today, 7 - dow);
    // Pregunta con respuesta Sí / No (botones en Android; en iPhone se toca y responde en la app)
    // deno-lint-ignore no-explicit-any
    if ((st.trans || []).some((t: any) => t.date === sun) || (st.transNo || []).includes(sun)) return { ok: 'ya respondió', sun };
    if (!(await once(`pastor-${today}`))) return { skipped: true, already: today };
    const q = `¿Hay transmisión internacional el ${fmtD(sun)}?`;
    if (!(await prep(`pastor-${today}`, () => editState((s2) => addNotif(s2, pastors, `${q} Responde Sí o No en Labores.`))))) return { error: 'sin datos' };
    const sent = await sendTo(pastors, 'Transmisión del domingo', `${q} Toca para responder Sí o No.`, `/?tr=${sun}`,
      [{ action: 'tr-si', title: 'Sí, hay' }, { action: 'tr-no', title: 'No hay' }]);
    return { sent, sun };
  }
  if (!lines.length) return { ok: 'nada pendiente' };
  if (!(await once(`pastor-${today}`))) return { skipped: true, already: today };
  const body = lines.join('\n');
  const note = dow >= 5 ? `${title}: ${lines.join(' · ')}` : `${title}: ${lines.join(' · ')}. Pon los enlaces a más tardar el miércoles en la pestaña Predicaciones.`;
  if (!(await prep(`pastor-${today}`, () => editState((s2) => addNotif(s2, pastors, note))))) return { error: 'sin datos' };
  const sent = await sendTo(pastors, title, body, '/?go=ens');
  return { sent, lines };
}

// ---- invitación a Leipzig: miércoles y viernes antes de la visita, a las 17:00 ----
// Llega a todos menos a los que viajan y a los que ya marcaron «Yo iré».
async function leipzigInvite() {
  const p = berlin(new Date());
  const today = `${p.year}-${p.month}-${p.day}`;
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  if (Number(p.hour) !== 17 || (dow !== 3 && dow !== 5)) return { skipped: true };
  const sat = plusDays(today, 6 - dow);
  const { data } = await SB.from('app_state').select('json').eq('id', 'main').maybeSingle();
  if (!data) return { error: 'sin datos' };
  const st = JSON.parse(data.json);
  // deno-lint-ignore no-explicit-any
  const l = (st.leipzig || []).find((x: any) => x.date === sat);
  if (!l) return { skipped: true, noVisit: sat };
  const going: string[] = l.going || [];
  // deno-lint-ignore no-explicit-any
  const to: string[] = (st.people || []).filter((x: any) => !x.deleted && !x.leipzig && !going.includes(x.id) && !(l.no || []).includes(x.id)).map((x: any) => x.id);
  if (!to.length) return { skipped: true, nobody: true };
  if (!(await once(`lz-${sat}-${today}`))) return { skipped: true, already: today };
  const pred = l.teaching ? ` Predicación: ${l.teaching}.` : '';
  if (!(await prep(`lz-${sat}-${today}`, () => editState((s2) => addNotif(s2, to, `Invitación: visita a Leipzig el sábado ${fmtD(sat).split(' ')[1]}.${pred} Si vas, toca «Yo iré» en Labores.`))))) return { error: 'sin datos' };
  const sent = await sendTo(to, 'Invitación a Leipzig', `Visita el sábado ${fmtD(sat).split(' ')[1]}.${pred} Si vas, toca «Yo iré» en la app.`, '/?go=lz');
  return { sent, sat };
}

// ---- recordatorio a quien da la introducción: que ponga la cita bíblica ----
// Jueves: el miércoles a las 10:00 y, si aún no la puso, el jueves a las 16:00.
// Domingo: el viernes a las 10:00 y, si aún no la puso, el sábado a las 16:00.
async function introReminders() {
  const p = berlin(new Date());
  const hour = Number(p.hour);
  const today = `${p.year}-${p.month}-${p.day}`;
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  const plan: Record<number, [number, number]> = { 3: [10, 1], 4: [16, 0], 5: [10, 2], 6: [16, 1] };
  const pl = plan[dow];
  if (!pl || hour !== pl[0]) return { skipped: true };
  const d = plusDays(today, pl[1]);
  const { data } = await SB.from('app_state').select('json').eq('id', 'main').maybeSingle();
  if (!data) return { error: 'sin datos' };
  const st = JSON.parse(data.json);
  if (!(st.published && st.published[d.slice(0, 7)])) return { skipped: true, unpublished: true };
  // deno-lint-ignore no-explicit-any
  if ((st.trans || []).some((t: any) => t.date === d)) return { skipped: true, trans: d };
  const pid: string | undefined = ((st.schedules?.[d.slice(0, 7)] || {})[d] || {}).pul;
  if (!pid || !alive(st).has(pid)) return { skipped: true, noIntro: d };
  if (st.intro?.[d]?.cita) return { ok: 'ya puso la cita', d };
  if (!(await once(`intro-${d}-${today}`))) return { skipped: true, already: today };
  const when = d === today ? 'hoy' : `el ${fmtD(d)}`;
  const title = `Tu introducción ${d === today ? 'de hoy' : 'del ' + fmtD(d)}`;
  const body = `Pon la cita bíblica que leerás (y el testimonio, si tienes: escrito, dictado o enlace) en Labores, para que los intérpretes se preparen.`;
  if (!(await prep(`intro-${d}-${today}`, () => editState((s2) => addNotif(s2, [pid], `Das la introducción ${when}: pon la cita bíblica que leerás (y el testimonio, si tienes: escrito, dictado o enlace) para que los intérpretes se preparen.`))))) return { error: 'sin datos' };
  const sent = await sendTo([pid], title, body, `/?go=ic&d=${d}`);
  return { sent, d, pid };
}

// ---- recordatorio del mismo día, a las 8:00 ----
async function todayReminder() {
  const p = berlin(new Date());
  if (Number(p.hour) !== 8) return { skipped: true };
  const date = `${p.year}-${p.month}-${p.day}`;
  // Primero se lee el estado; la clave se gasta solo si de verdad hay que avisar.
  const st = await readState();
  if (!st) return { error: 'sin datos' };
  if (!(st.published && st.published[date.slice(0, 7)])) return { skipped: true, unpublished: true };
  if (!(await once(`hoy-${date}`))) return { skipped: true, already: date };
  const ok = alive(st);
  const as: Record<string, string> = (st.schedules?.[date.slice(0, 7)] || {})[date] || {};
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  const [sn, hr] = SVC[dow];
  const by: Record<string, Set<string>> = {};
  for (const [k, pid] of Object.entries(as)) { const l = lblFor(st, date, k); if (l && pid && ok.has(pid)) (by[pid] ??= new Set()).add(l); }
  let sent = 0;
  for (const [pid, set] of Object.entries(by)) sent += await sendTo([pid], `Hoy colaboras en: ${[...set].join(', ')}`, `${sn} a las ${hr}.`);
  // deno-lint-ignore no-explicit-any
  for (const m of (st.meets || []).filter((m: any) => m.date === date)) {
    sent += await sendTo(invitees(st, m), `Hoy: ${m.title}`, `${m.time ? 'A las ' + m.time + '. ' : ''}${m.place || ''}`.trim() || 'Reunión convocada.');
  }
  return { date, sent };
}

// ---- reemplazos sin resolver: el día del culto a las 18:00 (sábado 17:00, domingo 8:00) a admin y pastor ----
// Igual que reqOpen/openReqs de app.js, solo para una fecha: puesto que existe ese día, sin nadie asignado, pedido no resuelto.
// deno-lint-ignore no-explicit-any
function openReqsS(st: any, date: string): any[] {
  const as = (st.schedules?.[date.slice(0, 7)] || {})[date]; if (!as) return [];
  const ok = alive(st);
  // deno-lint-ignore no-explicit-any
  const m: Record<string, any> = {};
  for (const r of st.reqs || []) {
    if (!r || r.date !== date || r.status === 'done' || !LBL[r.k] || !lblFor(st, date, r.k)) continue;
    if (as[r.k] && ok.has(as[r.k])) continue; // ya hay alguien
    if (!m[r.k] || (m[r.k].ts || 0) < (r.ts || 0)) m[r.k] = r;
  }
  return Object.values(m);
}
async function openReqReminder() {
  const p = berlin(new Date());
  const date = `${p.year}-${p.month}-${p.day}`;
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  if (Number(p.hour) !== (dow === 0 ? 8 : dow === 6 ? 17 : 18)) return { skipped: true };
  const st = await readState();
  if (!st) return { error: 'sin datos' };
  if (!(st.published && st.published[date.slice(0, 7)])) return { skipped: true, unpublished: true };
  const open = openReqsS(st, date);
  if (!open.length) return { ok: 'sin pendientes' };
  const key = `sinreemp-${date}`;
  if (!(await once(key))) return { skipped: true, already: date };
  // deno-lint-ignore no-explicit-any
  const to: string[] = (st.people || []).filter((x: any) => !x.deleted && ((x.admin && !x.kiosk) || x.pastor)).map((x: any) => x.id);
  // deno-lint-ignore no-explicit-any
  const nm = (id: string) => String(((st.people || []).find((x: any) => x.id === id) || {}).name || 'alguien').replace(/\.$/, '');
  const parts = open.map((r) => `${lblFor(st, date, r.k)} (${nm(r.from)} no puede)`);
  const [sn, hr] = SVC[dow];
  const nid = uid();
  const extra = { id: nid, date, go: { tab: 'hor', month: date.slice(0, 7), d: date, hor: true, label: 'Ver en el horario' }, ...(open.length === 1 ? { req: open[0].id } : {}) };
  if (!(await prep(key, () => editState((s2) => addNotif(s2, to, `Aún no hay reemplazo para el culto de hoy (${sn}, ${hr}): ${parts.join(' · ')}.`, extra))))) return { error: 'sin datos' };
  const sent = await sendTo(to, 'Aún no hay reemplazo', `Hoy, ${sn} a las ${hr}: ${parts.join(' · ')}. Toca para ver el horario.`, `/?n=${nid}`);
  return { sent, date, open: open.length };
}

async function daily() {
  const now = new Date();
  const p = berlin(now);
  // Aviso de lo que toca mañana: a las 20:30 (la tarea programada corre cada 30 minutos); la de las 21:00 sirve de reintento.
  const h = Number(p.hour), mi = Number(p.minute);
  if (!((h === 20 && mi >= 30) || (h === 21 && mi < 30))) return { skipped: true, hour: p.hour, minute: p.minute };
  const q = berlin(new Date(now.getTime() + 24 * 3600e3));
  const date = `${q.year}-${q.month}-${q.day}`;
  const st = await readState();
  if (!st) return { error: 'sin datos' };
  // Meses en borrador: no se avisa (y la clave no se gasta).
  if (!(st.published && st.published[date.slice(0, 7)])) return { skipped: true, unpublished: true };
  // Solo una vez por día, aunque alguien llame a la función más veces.
  if (!(await once(date))) return { skipped: true, already: date };
  const ok = alive(st);
  const as: Record<string, string> = (st.schedules?.[date.slice(0, 7)] || {})[date] || {};
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  const [sn, hr] = SVC[dow];
  const by: Record<string, Set<string>> = {};
  for (const [k, pid] of Object.entries(as)) { const l = lblFor(st, date, k); if (l && pid && ok.has(pid)) (by[pid] ??= new Set()).add(l); }
  let sent = 0;
  for (const [pid, set] of Object.entries(by)) sent += await sendTo([pid], `Mañana colaboras en: ${[...set].join(', ')}`, `${sn} del ${DOW[dow]} a las ${hr}.`);
  // deno-lint-ignore no-explicit-any
  for (const m of (st.meets || []).filter((m: any) => m.date === date)) {
    sent += await sendTo(invitees(st, m), `Mañana: ${m.title}`, `${m.time ? 'A las ' + m.time + '. ' : ''}${m.place || ''}`.trim() || 'Reunión convocada.');
  }
  return { date, sent };
}

// ---- calendario (Google Calendar, iPhone): enlace personal y secreto ----
const enc = new TextEncoder();
let HK: CryptoKey | null = null;
async function sig(id: string) {
  HK ??= await crypto.subtle.importKey('raw', enc.encode(Deno.env.get('VAPID_PRIVATE_KEY') + ':cal'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const b = new Uint8Array(await crypto.subtle.sign('HMAC', HK, enc.encode(id)));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 24);
}
const icsTxt = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
// Comparación en tiempo constante (la firma del enlace)
const sameStr = (a: string, b: string) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const isDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);
const uidSafe = (s: unknown) => String(s ?? '').replace(/[^\w-]/g, '');
function fold(l: string) {
  const out: string[] = [];
  const b = enc.encode(l);
  if (b.length <= 74) return l;
  let cur = '';
  for (const ch of l) { if (enc.encode(cur + ch).length > 73) { out.push(cur); cur = ' ' + ch; } else cur += ch; }
  out.push(cur);
  return out.join('\r\n');
}
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE'];
const lt = (date: string, hm: string) => date.replace(/-/g, '') + 'T' + hm.replace(':', '') + '00';
function plus(hm: string, min: number) { const [h, m] = hm.split(':').map(Number); const t = h * 60 + m + min; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
const ORDERK = Object.keys(LBL);
async function calendar(pid: string, t: string) {
  if (!pid || !t || !sameStr(t, await sig(pid))) return new Response('Enlace no válido', { status: 403 });
  const { data } = await SB.from('app_state').select('json').eq('id', 'main').maybeSingle();
  if (!data) return new Response('sin datos', { status: 500 });
  const st = JSON.parse(data.json);
  const all = pid === '*todos';
  // deno-lint-ignore no-explicit-any
  const people: any[] = st.people || [];
  const me = people.find((x) => x.id === pid);
  if (!all && (!me || me.deleted)) return new Response('Enlace no válido', { status: 403 });
  const nm = (id: string) => (people.find((x) => x.id === id) || {}).name || id;
  const p0 = berlin(new Date());
  const from = `${p0.year}-${p0.month}-01`.slice(0, 7);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const L: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Labores Berlin//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${all ? 'Labores Berlín · todos' : 'Mis labores · Berlín'}`, 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H', ...VTZ];
  const ev = (uid: string, date: string, hm: string, mins: number, sum: string, desc: string) => {
    // Si el final pasa de la medianoche, DTEND va al día siguiente (nunca antes que DTSTART).
    const [h0, m0] = hm.split(':').map(Number), endDate = h0 * 60 + m0 + mins >= 1440 ? plusDays(date, 1) : date;
    L.push('BEGIN:VEVENT', `UID:${uid}@labores-berlin`, `DTSTAMP:${stamp}`, `DTSTART;TZID=Europe/Berlin:${lt(date, hm)}`, `DTEND;TZID=Europe/Berlin:${lt(endDate, plus(hm, mins))}`,
      `SUMMARY:${icsTxt(sum)}`, `LOCATION:${icsTxt('Pistoriusstraße 114, Berlin')}`);
    // Enlace que abre la app en ese día (en Android abre la app instalada; en iPhone, Safari)
    const link = `https://labores-berlin.pages.dev/?go=mis&d=${date}`;
    const d2 = `${desc.replace(/\n?Ver en la app: https:\/\/labores-berlin\.pages\.dev/, '')}\nAbrir en la app: ${link}`.trim();
    L.push(`DESCRIPTION:${icsTxt(d2)}`, `URL:${link}`);
    L.push('END:VEVENT');
  };
  for (const ym of Object.keys(st.schedules || {}).sort()) {
    if (ym < from || !(st.published && st.published[ym])) continue;
    for (const [date, as] of Object.entries((st.schedules[ym] || {}) as Record<string, Record<string, string>>).sort()) {
      if (!isDate(date) || !as || typeof as !== 'object') continue;
      const dow = new Date(date + 'T12:00:00Z').getUTCDay();
      const [sn, hr] = SVC[dow];
      const ks = Object.keys(as).filter((k) => as[k] && lblFor(st, date, k)).sort((a, b) => ORDERK.indexOf(a) - ORDERK.indexOf(b));
      if (all) {
        if (!ks.length) continue;
        ev(`${date}-todos`, date, hr, 120, `${sn} · labores`, ks.map((k) => `${lblFor(st, date, k)}: ${nm(as[k])}`).join('\n'));
      } else {
        const mine = [...new Set(ks.filter((k) => as[k] === pid).map((k) => lblFor(st, date, k)))];
        if (mine.length) ev(`${date}-${uidSafe(pid)}`, date, hr, 120, `Labor: ${mine.join(', ')}`, `${sn} del ${DOW[dow]} a las ${hr}.\nVer en la app: https://labores-berlin.pages.dev`);
        // Gabriela: los días de alabanza en que David no tiene labor, va ella a la alabanza (sin labor).
        if (pid === 'gabriela' && !mine.length && [1, 3, 5].includes(dow) && !Object.values(as).includes('david'))
          ev(`${date}-alab-${uidSafe(pid)}`, date, hr, 120, 'Alabanza (vas tú)', 'Ese día vas tú a la alabanza. No tienes labor.');
      }
    }
  }
  // Visitas a Leipzig: en el calendario de quien dijo «Yo iré» o viaja siempre (y todas en el calendario completo).
  // deno-lint-ignore no-explicit-any
  for (const l of (st.leipzig || []) as any[]) {
    if (!isDate(l.date) || l.date.slice(0, 7) < from) continue;
    if (!all && !me.leipzig && !(l.going || []).includes(pid)) continue;
    const lu = `lz-${uidSafe(l.id) || l.date}-${uidSafe(pid) || 'todos'}`;
    const link = `https://labores-berlin.pages.dev/?go=lz`;
    const desc = `Predicación: ${l.teaching || 'por definir'}\nAbrir en la app: ${link}`;
    L.push('BEGIN:VEVENT', `UID:${lu}@labores-berlin`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${l.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${plusDays(l.date, 1).replace(/-/g, '')}`,
      `SUMMARY:${icsTxt('Visita a Leipzig')}`, `LOCATION:${icsTxt('Leipzig')}`, `DESCRIPTION:${icsTxt(desc)}`, `URL:${link}`, 'END:VEVENT');
  }
  // deno-lint-ignore no-explicit-any
  for (const m of (st.meets || []) as any[]) {
    if (!isDate(m.date) || m.date.slice(0, 7) < from) continue;
    if (!all && !invitees(st, m).includes(pid)) continue;
    const hm = /^\d{1,2}:\d{2}$/.test(m.time || '') ? m.time.padStart(5, '0') : '';
    const sum = `Reunión: ${m.title || ''}`;
    const mu = `meet-${uidSafe(m.id) || m.date}-${uidSafe(pid) || 'todos'}`;
    if (hm && Number(hm.slice(0, 2)) < 24 && Number(hm.slice(3)) < 60) ev(mu, m.date, hm, 60, sum, m.place || '');
    else L.push('BEGIN:VEVENT', `UID:${mu}@labores-berlin`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${m.date.replace(/-/g, '')}`, `SUMMARY:${icsTxt(sum)}`, ...(m.place ? [`DESCRIPTION:${icsTxt(m.place)}`] : []), 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return new Response(L.map(fold).join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } });
}

// Enlace al tocar el aviso: solo /?n=…, /?go=…, /?d=… (valores cortos y simples); si no, la portada.
const okUrl = (u: unknown) => typeof u === 'string' && /^\/\?(?:(?:n|go|d)=[\w.-]{1,80})(?:&(?:n|go|d)=[\w.-]{1,80})*$/.test(u) ? u : '/';
const RL = { max: 40, mins: 10 };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method === 'GET') { const q = new URL(req.url).searchParams; return calendar(q.get('p') || '', q.get('t') || ''); }
  // deno-lint-ignore no-explicit-any
  const b: any = await req.json().catch(() => ({}));
  // Aviso de prueba a una persona. Solo con una clave de un solo uso creada antes en push_log (day = 'test:<clave>')
  // por quien administra la base; se borra al usarla. Devuelve los errores del servicio de avisos para diagnosticar.
  if (b.mode === 'test') {
    if (typeof b.nonce !== 'string' || !/^[a-z0-9]{24,64}$/.test(b.nonce) || typeof b.to !== 'string') return json({ error: 'no autorizado' }, 401);
    const { data: used } = await SB.from('push_log').delete().eq('day', 'test:' + b.nonce).select('day');
    if (!used?.length) return json({ error: 'no autorizado' }, 401);
    let to = [b.to];
    if (b.to === '*') { const { data: all } = await SB.from('push_subs').select('person_id'); to = [...new Set((all ?? []).map((x: { person_id: string }) => x.person_id))]; }
    const errors: string[] = [];
    const sent = await sendTo(to, b.decl === false ? 'Prueba A' : 'Prueba de avisos', b.decl === false ? 'Aviso de prueba A (formato de antes).' : b.to === '*' ? 'Es solo una prueba: si ves esto, los avisos funcionan en tu celular. No tienes que hacer nada.' : 'Si ves esto, los avisos funcionan en este aparato.', '/?go=mis', undefined, b.decl !== false, errors);
    return json({ sent, errors });
  }
  if (b.mode === 'daily') {
    // Limpieza de filas viejas del límite de frecuencia
    try { await SB.from('push_log').delete().like('day', 'rl:%').lt('sent_at', new Date(Date.now() - 864e5).toISOString()); } catch (e) { console.error('limpieza rl', e); }
    // Cada tarea por separado: si una falla, las demás siguen.
    const safe = async (f: () => Promise<unknown>) => { try { return await f(); } catch (e) { console.error(e); return { error: String(e) }; } };
    return json({ monthly: await safe(monthly), pastor: await safe(pastorReminders), today: await safe(todayReminder), intro: await safe(introReminders), reemplazos: await safe(openReqReminder), leipzig: await safe(leipzigInvite), daily: await safe(daily) });
  }
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await SB.auth.getUser(token);
  const email = u?.user?.email?.toLowerCase();
  if (!email) return json({ error: 'no autorizado' }, 401);
  const { data: m } = await SB.from('members').select('person_id,is_admin').eq('email', email).maybeSingle();
  if (!m) return json({ error: 'no es miembro' }, 403);
  if (b.mode === 'ping') {
    // Prueba (solo administradores): envía un aviso a los administradores.
    if (!m.is_admin) return json({ error: 'solo admin' }, 403);
    const st = await readState();
    // deno-lint-ignore no-explicit-any
    const admins = st ? (st.people || []).filter((x: any) => x.admin && !x.deleted).map((x: any) => x.id) : [];
    const errors: string[] = [];
    const sent = await sendTo(admins, 'Prueba de Labores Berlín', 'Si ves esto, las notificaciones funcionan.', '/', undefined, true, errors);
    return json({ sent, errors });
  }
  if (b.mode === 'delete-me') {
    // Borrar mi cuenta: se borran los datos personales y la cuenta de acceso.
    const pid = m.person_id;
    const today = (() => { const p = berlin(new Date()); return `${p.year}-${p.month}-${p.day}`; })();
    const st = await editState((st) => {
      // deno-lint-ignore no-explicit-any
      const p = (st.people || []).find((x: any) => x.id === pid);
      if (!p) return;
      Object.assign(p, { name: 'Persona eliminada', email: '', phone: '', roles: [], days: [], blocked: [], deleted: Date.now(), admin: false, pastor: false });
      for (const k of ['photo', 'predPref', 'privacy', 'sex', 'avoidSlots', 'favorSlots', 'avoidDays', 'leipzig', 'noSlots', 'maxOne', 'introNotWith', 'freeAlab']) delete p[k];
      const freed: string[] = [];
      for (const ym of Object.keys(st.schedules || {})) for (const [d, as] of Object.entries((st.schedules[ym] || {}) as Record<string, Record<string, string>>)) {
        if (d < today || !as) continue;
        for (const k of Object.keys(as)) if (as[k] === pid) { delete as[k]; freed.push(d); }
      }
      // Quitar su id de visitas, disponibilidad, reuniones, avisos y asignaciones fijas
      // deno-lint-ignore no-explicit-any
      for (const l of (st.leipzig || []) as any[]) { if (Array.isArray(l.going)) l.going = l.going.filter((x: string) => x !== pid); if (Array.isArray(l.no)) l.no = l.no.filter((x: string) => x !== pid); }
      // deno-lint-ignore no-explicit-any
      for (const av of Object.values(st.avReqs || {}) as any[]) if (av && av.done) delete av.done[pid];
      // deno-lint-ignore no-explicit-any
      for (const mt of (st.meets || []) as any[]) if (mt && mt.rsvp) delete mt.rsvp[pid];
      // deno-lint-ignore no-explicit-any
      for (const n of (st.notifs || []) as any[]) { if (Array.isArray(n.to)) n.to = n.to.filter((x: string) => x !== pid); if (Array.isArray(n.read)) n.read = n.read.filter((x: string) => x !== pid); }
      // deno-lint-ignore no-explicit-any
      for (const f of Object.values(st.fixed || {}) as any[]) if (f && typeof f === 'object') for (const k of Object.keys(f)) if (f[k] === pid) delete f[k];
      // deno-lint-ignore no-explicit-any
      const admins = (st.people || []).filter((x: any) => ((x.admin && !x.kiosk) || x.pastor) && !x.deleted && x.id !== pid).map((x: any) => x.id);
      if (admins.length) addNotif(st, admins, `Una persona borró su cuenta en la app.${freed.length ? ` Quedaron labores sin asignar: ${[...new Set(freed)].sort().join(', ')}. Revisa el horario.` : ''}`);
    });
    if (!st) return json({ ok: false });
    await SB.from('push_subs').delete().eq('person_id', pid);
    await SB.from('members').delete().eq('person_id', pid);
    try { await SB.from('private_info').delete().eq('person_id', pid); } catch (_) { /* la tabla puede no existir todavía */ }
    const { error } = await SB.auth.admin.deleteUser(u!.user!.id);
    return json({ ok: !error });
  }
  if (b.mode === 'caltoken') {
    const base = `${Deno.env.get('SUPABASE_URL')}/functions/v1/push`;
    const out: Record<string, string> = { me: `${base}?p=${encodeURIComponent(m.person_id)}&t=${await sig(m.person_id)}` };
    if (m.is_admin) out.all = `${base}?p=${encodeURIComponent('*todos')}&t=${await sig('*todos')}`;
    return json(out);
  }
  // Límite de frecuencia: máximo 40 envíos cada 10 minutos por persona.
  const rlPre = `rl:${m.person_id}:`;
  await SB.from('push_log').insert({ day: `${rlPre}${Date.now()}:${uid()}` });
  const { count } = await SB.from('push_log').select('day', { count: 'exact', head: true }).like('day', `${rlPre}%`).gt('sent_at', new Date(Date.now() - RL.mins * 60e3).toISOString());
  if ((count ?? 0) > RL.max) return json({ sent: 0, limited: true }, 429);
  const st = await readState();
  const ok = st ? alive(st) : new Set<string>();
  const to = [...new Set((Array.isArray(b.to) ? b.to : []).filter((x: unknown) => typeof x === 'string' && ok.has(x)) as string[])].slice(0, 200);
  const sent = await sendTo(to, String(b.title || 'Labores Berlín').slice(0, 120), String(b.body || '').slice(0, 500), okUrl(b.url));
  return json({ sent });
});
