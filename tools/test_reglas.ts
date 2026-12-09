// Prueba: las reglas copiadas en el conector (supabase/functions/mcp) dan lo mismo que las de la app (public/app.js).
// Compara slotsAt() y why() en muchos casos al azar (mismas personas, mismo día, mismas asignaciones).
// Correr:  deno run --allow-read tools/test_reglas.ts
// La regla de «alabanza libre» (freeAlab) no está en el conector a propósito: no se prueba.

const root = new URL('..', import.meta.url);

// ---- objeto falso que acepta cualquier uso (para el navegador y las librerías) ----
// deno-lint-ignore no-explicit-any
const fake: any = new Proxy(function () {}, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : fake),
  apply: () => fake,
  construct: () => fake,
});

// ---- app.js ----
// deno-lint-ignore no-explicit-any
const g = globalThis as any;
Object.assign(g, {
  window: g, document: fake, __MOVED: true, CFG: { url: 'x', key: 'x' }, supabase: fake,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }),
});
const appSrc = await Deno.readTextFile(new URL('public/app.js', root));
(0, eval)(appSrc + '\n;globalThis.__APP={why,slotsAt,setState:s=>{state=s}};');
const APP = g.__APP;

// ---- conector (sin sus librerías ni el servidor) ----
let mcpSrc = await Deno.readTextFile(new URL('supabase/functions/mcp/index.ts', root));
mcpSrc = mcpSrc.replace(/^import .*$/gm, '')
  .replace('Deno.serve(', '((_f: unknown) => 0)(')
  + '\nexport { why, slotsAt };';
const stubs = 'const F: any = (globalThis as any).__FAKE; const Deno: any = { env: { get: () => "" } }; const McpServer = F, WebStandardStreamableHTTPServerTransport = F, z = F, webpush = F, createClient = F;\n';
g.__FAKE = fake;
const MCP = await import('data:application/typescript;base64,' + btoa(String.fromCharCode(...new TextEncoder().encode(stubs + mcpSrc))));

// ---- datos al azar (con semilla, para que un fallo se pueda repetir) ----
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }
const ROLES = ['pulpito', 'sonido', 'puerta', 'trad_de', 'trad_en', 'predicacion', 'ofrendas', 'guardar', 'guardar_sup', 'microfonos', 'entrega'];
const IDS = ['david', 'javier', 'oswaldo', 'gabriela', 'carlos', 'leidy', 'valery', 'denisse', 'mafe', 'roxana', 'katherine', 'marion', 'tomasa', 'luis'];
const YM = '2026-12';
const dates = Array.from({ length: 31 }, (_, i) => `${YM}-${String(i + 1).padStart(2, '0')}`);

// deno-lint-ignore no-explicit-any
function fixture(r: () => number): any {
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const people = IDS.map((id) => {
    // deno-lint-ignore no-explicit-any
    const p: any = {
      id, name: id[0].toUpperCase() + id.slice(1) + (r() < 0.1 ? '.' : ''),
      roles: ROLES.filter(() => r() < 0.35), days: [0, 1, 2, 3, 4, 5, 6].filter(() => r() < 0.75),
      blocked: dates.filter(() => r() < 0.08), pastor: r() < 0.15,
    };
    if (r() < 0.8) p.email = id + '@x.de';
    if (r() < 0.15) p.maxOne = true;
    if (r() < 0.15) p.leipzig = true;
    if (r() < 0.1) p.noSlots = ['de_intro', 'puerta'];
    if (r() < 0.2) p.introNotWith = pick(IDS);
    if (r() < 0.2) p.predNotWith = pick(IDS);
    return p;
  });
  const done: Record<string, boolean> = {};
  for (const id of IDS) if (r() < 0.6) done[id] = true;
  return {
    people, schedules: {}, leipThuRule: true,
    leipzig: [{ id: 'l1', date: '2026-12-12', going: [] }, { id: 'l2', date: '2026-12-26', going: [] }],
    trans: [{ id: 't1', date: '2026-12-13' }],
    avReqs: r() < 0.7 ? { [YM]: { deadline: '2026-11-22', done } } : {},
  };
}

let checks = 0;
const fails: string[] = [];
for (let seed = 1; seed <= 40; seed++) {
  const r = rng(seed);
  const st = fixture(r);
  APP.setState(st);
  // deno-lint-ignore no-explicit-any
  const acc = new Set<string>(st.people.filter((p: any) => p.email).map((p: any) => p.id));
  for (const d of dates) {
    const sa = APP.slotsAt(d), sm = MCP.slotsAt(st, d);
    // deno-lint-ignore no-explicit-any
    const ka = sa.map((s: any) => s.k).join(','), km = sm.map((s: any) => s.k).join(',');
    if (ka !== km) { fails.push(`slotsAt ${d} (semilla ${seed}): app [${ka}] / conector [${km}]`); continue; }
    const as: Record<string, string> = {};
    for (const s of sa) if (r() < 0.6) as[s.k] = IDS[Math.floor(r() * IDS.length)];
    for (const s of sa) for (const p of st.people) {
      const a = APP.why(p, s, d, as, sa), m = MCP.why(st, acc, p, s, d, as, sm);
      checks++;
      if (a.replace(/\.(?= o |$)/g, '') !== m.replace(/\.(?= o |$)/g, '')) fails.push(`why ${p.id} → ${s.k} el ${d} (semilla ${seed}): app «${a}» / conector «${m}»`);
    }
  }
}
if (fails.length) {
  console.error(`${fails.length} diferencias entre la app y el conector (de ${checks}):\n` + fails.slice(0, 15).join('\n'));
  Deno.exit(1);
}
console.log(`OK: app y conector dan lo mismo en ${checks} casos.`);
Deno.exit(0); // app.js deja temporizadores vivos
