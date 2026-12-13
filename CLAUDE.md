# Labores Berlín — guía para seguir el proyecto en Claude Code

App web instalable (PWA) para organizar las labores del grupo de Pistoriusstraße 114 (Berlín): quién sirve cada culto, avisos al celular, disponibilidad, reemplazos, fichas para intérpretes.

- **Producción:** https://labores-berlin.pages.dev (Cloudflare Pages, rama `main`)
- **Dirección vieja:** https://labores-berlin-idmji.pages.dev → solo muestra «Esta app ya no funciona, bórrala» (`public/go.js`). Borrar ese proyecto de Cloudflare cuando todos hayan reinstalado.
- **Repo:** GitHub `davidico/labores-Berlin-IDMJI` (el remoto viejo `labores-berlin-idmji` redirige)
- **Admin y responsable de datos:** David Ismael Cueva Ortiz (usuario de la app: `david`, admin)
- **Idioma de la app y de los usuarios:** español; muchos celulares están en alemán → en instrucciones poner el término alemán entre paréntesis, p. ej. «Instalar app *(App installieren)*».
- **No poner nunca el nombre de la iglesia ni «idmji»** en nada visible (textos, dominio, avisos).

---

## Cómo publicar (siempre así)

1. Cambiar el código.
2. **Subir la versión en 3 sitios** (cada publicación sube +0.1, hoy va en **18.6**):
   - `public/app.js` → `const APPV = 'X.Y'`
   - `public/version.json` → `{"v":"X.Y"}`
   - `public/sw.js` → `const CACHE = 'labores-vNN'` (+1, hoy `labores-v192`)
3. `bash tools/revisar.sh` (sintaxis de `app.js`, tipos de las dos funciones con `deno check` y prueba `tools/test_reglas.ts`: las reglas copiadas en `mcp` dan lo mismo que las de la app; si no hay deno, lo baja con npx). **Correrlo también antes de desplegar una función.**
4. Probar (ver «Pruebas»).
5. `git commit` con mensaje en español «Versión X.Y: qué cambió» y `git push origin main`. Cloudflare publica solo en 1–2 min.
6. La app instalada se actualiza sola: al volver a abrirla compara `version.json` y recarga; cada 30 min muestra un aviso de actualización.

El usuario quiere que se publique directo, sin pedir permiso, y que se diga qué cambió en pocas líneas.

## Estructura

```
public/
  index.html        Estructura + TODO el CSS (bloques <style>; agregar estilos nuevos al final, antes de </style>)
  app.js            Toda la lógica (~1.300 líneas, JS sin framework, sin build)
  sw.js             Service worker: caché, notificaciones push, clic en notificación (?n= / ?go= / ?tr=)
  go.js             Aviso de «la app cambió de dirección» (solo en el dominio viejo)
  privacy.js        Aviso de privacidad ES/DE (PRIV_V = versión; subirla obliga a aceptar de nuevo)
  config.js         URL y anon key de Supabase
  vendor/           supabase-js 2.117.3 y jspdf 2.5.1 + autotable 3.8.2 copiados de npm (sin CDN); jspdf se carga solo al descargar un PDF (`loadJs` en `savePdf`)
  version.json      Versión publicada (para la autoactualización)
  _headers          CSP + no-cache para HTML/JS (Cloudflare)
  manifest.webmanifest, icon-*.png, badge.png (ícono «LB» de la notificación)
supabase/
  functions/push/index.ts   Función Edge (Deno/TypeScript): avisos, calendario ICS, borrar cuenta
  push.sql                  pg_cron: llama a la función cada 30 min
  schema.sql                Tablas
  seguridad.sql             private_info, reglas por persona, guardia del estado (solo admin), historial
tools/
  revisar.sh                Revisión antes de publicar/desplegar
  test_reglas.ts            Prueba: why()/slotsAt() de app.js = las del conector mcp
```

**CSP:** `script-src 'self'` (las librerías están en `public/vendor/`, no se usa CDN; para subir de versión, bajar el archivo de npm, cambiar el nombre en `index.html` y en `SHELL` de `sw.js`) → **nada de scripts inline ni `onclick=`**. Todos los eventos van por delegación: `document.addEventListener('click', …closest('[data-a]'))` con `data-a="accion"` y `data-v="valor"`, y el `switch(a)` grande en `app.js`. Los `input` usan `data-c` o listeners delegados.

## Arquitectura

- **Frontend:** `render()` reconstruye `#app` con template strings a partir de `state` y `ui`. Cada pestaña es una función `vMis`, `vCal`, `vDisp`, `vHor`, `vEns`, `vPer`, `vAj`; en PC (≥1024 px) `vMis` se reemplaza por `vDash` (panel de escritorio) y el menú pasa a la izquierda.
- **Datos:** Supabase. Todo el estado compartido es **un solo documento JSON** en la tabla `app_state` (fila `id='main'`, columnas `json` y `version`). Se guarda con control de versión (`save()` → `push()`), y llega en tiempo real a los demás (Realtime). Funciona bien para ~22 usuarios; si crece, separar en tablas.
- **Datos privados:** teléfono y correo van en la tabla `private_info` (solo admin y la propia persona). Cuando el admin entra, `movePriv()` los pasa allí y marca `state.privMoved`; desde entonces `sharedObj()` los quita del estado compartido y `applyPriv()` los vuelve a poner en memoria. Si la tabla no existe, todo sigue como antes.
- **Guardia del estado (`seguridad.sql`):** un trigger rechaza (código 42501) que alguien que no es admin cambie admin/pastor/roles, `fixed`, `published` o quite personas (sacarlas del arreglo o marcar `deleted`; aplicado en producción el 8 dic 2026); guarda las últimas 150 versiones en `app_state_history`.
- **Sincronización:** el último estado sincronizado se guarda en `localStorage` (`labores-berlin-v1-base`) para unir cambios pendientes al volver; al volver a la app se hace `refetch()`; Realtime no redibuja mientras alguien escribe (`softRender()`).
- **Otras tablas:** `members` (email ↔ person_id, is_admin; cada uno ve solo su fila), `push_subs` (suscripciones Web Push), `push_log` (para no repetir avisos), bucket `fichas` (casi en desuso; ahora las fichas son enlaces de Drive).
- **Auth:** Supabase email + contraseña. Nunca ver ni pedir contraseñas.
- **Función `push`** (Verify JWT desactivado; se valida por dentro), modos:
  - `{"mode":"daily"}` → la llama pg_cron cada 30 min; ejecuta `monthly()`, `pastorReminders()`, `todayReminder()`, `introReminders()`, `openReqReminder()`, `leipzigInvite()`, `daily()`. Cada aviso se deduplica con `once(clave)` o `push_log`.
  - `{"mode":"send", to, title, body, url}` → la usa la app (`pushOut`) para avisos por acción. `url` solo acepta rutas internas `/?…`.
  - `GET ?p=<persona>&t=<firma>` → calendario ICS personal (HMAC con `VAPID_PRIVATE_KEY+':cal'`; `*todos` = calendario completo para admin).
  - `caltoken`, `delete-me` (borra cuenta y anonimiza), `ping`.
  - Cada evento del calendario ICS lleva `URL` y «Abrir en la app: …/?go=mis&d=<fecha>», que abre Labores en ese día.
  - `{"mode":"test", nonce, to}` → aviso de prueba a una persona; solo con una clave de un solo uso insertada antes en `push_log` (`day='test:<clave>'`, desde el SQL de Supabase). Devuelve `{sent, errors}`. Con `to:'*'` va a todos los que tienen avisos activados. Se llama con `net.http_post` desde SQL. Los nombres de puesto de los avisos y del calendario salen de `lblFor()` (domingo con transmisión: sin `pul` ni `*_pred`, «saludo y preámbulo», «testimonios y despedida»).
  - web-push con `{ TTL: 43200, urgency: 'high' }`.
  - **iPhone/iPad (endpoints `push.apple.com`): formato declarativo** (`payloadFor`: `web_push: 8030` + `notification{title, body, navigate, silent:false}`, además de `title/body/url` para iPhone viejos). Probado el 15 nov: con el formato de antes el aviso llegaba sin vibrar; con este enciende la pantalla y vibra. El sonido depende del iPhone (Ajustes › Notificaciones › Labores › Sonidos); la app no lo puede forzar. Android sigue con el formato de siempre.
- **Desplegar la función:** sin CLI. Con un token de Supabase (guardado como secreto del entorno `labores-Berlin-IDMJI` de Claude Code, host `api.supabase.com`) se puede usar la Management API (`/v1/projects/hooqurezzjbzcgjtuqnn/functions/deploy?slug=push`, `verify_jwt:false`; SQL con `/database/query`). Si no, desde el panel de Supabase (Edge Functions → push → Code): reemplazar el código, «Deploy updates», confirmar. **Mantener `supabase/functions/push/index.ts` idéntico a lo desplegado** (comparar SHA-256). El repo NO despliega la función solo.

## Conector de Claude (función `mcp`)

- **Qué es:** un servidor MCP (Edge Function `supabase/functions/mcp/index.ts`, `verify_jwt:false`) para que el chat de Claude del admin lea y cambie la app. Se agrega en claude.ai › Configuración › Conectores › «Agregar conector personalizado» con la dirección `https://hooqurezzjbzcgjtuqnn.supabase.co/functions/v1/mcp/<MCP_KEY>`.
- **Seguridad: la dirección es la contraseña.** `MCP_KEY` (64 caracteres hex) es un secreto de las funciones de Supabase; sin ella responde 404 (sin `WWW-Authenticate`, para que Claude no intente OAuth). Si se filtra: cambiar `MCP_KEY` (Supabase › Edge Functions › Secrets o Management API `/secrets`) y volver a agregar el conector. **Nunca escribir la clave en el repo ni en el chat.**
- **Actúa como David (admin)**, escribe `app_state` con control de versión (`mutate`, reintenta si hay conflicto) y manda los avisos igual que la app (aviso en la app + push). Nunca lee `private_info`.
- **Herramientas:** `buscar_persona`, `ver_dia`, `ver_mes`, `labores_de_persona`, `candidatos_puesto`, `ver_predicaciones` (solo leer); `asignar_puesto` (pide `forzar` si `why()` da un motivo), `quitar_de_puesto`, `agregar_ensenanza`, `editar_ensenanza` (título y fichas; cierra reportes de fichas y avisa), `mover_ensenanza`, `transmision` (agregar/quitar; no rellena puestos como `fixDate`, informa los vacíos), `visita_leipzig` (crear/editar; saca a los viajeros de ese sábado), `enviar_mensaje`, `crear_reunion`. Las que avisan a gente tienen `confirmar`: sin él solo devuelven una vista previa.
- **Reglas duplicadas:** `slotsFor`/`slotsAt`/`why`/`combo`/`svcGone` de app.js y `teachMapS`/`sendTo` de push están copiadas en `mcp`: **si cambian en la app, cambiarlas también allí** (`tools/test_reglas.ts` avisa si `why`/`slotsAt` no coinciden; la regla `freeAlab` falta a propósito).
- **Desplegado:** versión 4 (10 dic 2026: entrega de ofrendas y micrófonos ya no se combinan), SHA-256 `21bee0b219a3e8aa23aff21320bc578c18f65b0cc5bbd394b0d4ed52c3beead8`. Desplegar con `POST /v1/projects/hooqurezzjbzcgjtuqnn/functions/deploy?slug=mcp` (multipart: `metadata={"entrypoint_path":"index.ts","name":"mcp","verify_jwt":false}` + `file`). Probar desde SQL con `net.http_post` a la dirección con la clave (desde el entorno de Claude Code no se llega a `*.supabase.co`).
- **Pruebas locales:** reemplazar los `npm:` por paquetes de Node, un Supabase falso y `Deno.serve` falso, transpilar con esbuild y mandar JSON-RPC (`initialize`, `tools/list`, `tools/call`).

## Modelo de datos (`state`)

| Clave | Qué es |
|---|---|
| `people[]` | `{id, name, sex, roles[], admin, pastor, leipzig, phone, photo, privacy:{v,ts}, days, blocked[], avoidSlots, favorSlots, avoidDays, deleted}` |
| `schedules[ 'YYYY-MM' ][ 'YYYY-MM-DD' ][ slotKey ]` | id de la persona asignada |
| `published[ 'YYYY-MM' ]` | mes visible para todos (si no, borrador) |
| `teachings[]` | `{id, title, linkDe, linkEn, pin?, pinAuto?, unpinned?}` en orden |
| `teachStart` | fecha desde la que se reparten las enseñanzas |
| `trans[]` | transmisiones `{id, date (domingo), link, note}` |
| `transNo[]` | domingos en que el pastor respondió «No hay transmisión» |
| `leipzig[]` | visitas `{id, date (sábado), teaching, linkDe, linkEn, going[], no[]}` |
| `intro[ fecha ]` | `{cita, link, tnote}` que pone quien da la introducción (`tnote`: nota de una línea del testimonio, máx. 140, edición `in|fecha`; en «Tu introducción» la cita, el enlace y debajo la nota, cada uno con su lápiz pequeño `.pen.sm` en filas `.tlrow`; la ven, sin la palabra «nota», el intérprete de la introducción en `introInfo` y quien predica ese día en su tarjeta) |
| `linkReps[]` | reportes de fichas `{id, kind:'t'|'l', tid, lang, d, by, note, ts, open, to[]}` |
| `notifs[]` | avisos en la app `{id, ts, to[], text, read[], by, date?, go?}` |
| `reqs[]`, `msgs[]`, `meets[]` | reemplazos/llego tarde, mensajes a equipos, reuniones |
| `avReqs[ 'YYYY-MM' ]` | pedido de disponibilidad `{deadline, done{}}` |
| `fixed` | asignaciones fijas por día de semana (sonido, puerta) |
| `grab[ 'YYYY-MM-DD' ]` | grabaciones del culto `{intro?, pred?, culto?, title, by, ts}` (enlaces a la nube) |

## Reglas de negocio importantes

- **Cultos (`SVC`):** Lun/Mié/Vie Alabanza 18:30 · Mar/Sáb Estudio bíblico (Sáb 18:00) · Jue Enseñanza 18:30 · Dom Enseñanza 10:00.
- **Un culto «pasa»** (`svcGone(d)`) a las **20:00** si es de la tarde (18:00/18:30) y 150 min después si es el domingo 10:00 (12:30): desaparece de Labores y Por día; en la Tabla del horario el día queda gris y bloqueado. **La semana termina el domingo a las 13:00** (`weekPast`).
- **Enseñanzas:** se reparten en orden sobre jueves y domingos, saltando domingos con transmisión (`teachMap()`). Las **fijas** (`pin`) no se corren. **La del día que predica David se fija sola** (`autoPinDavid()`). La misma lógica está duplicada en el servidor (`teachMapS`) → cambiar las dos.
- **Jueves antes de una visita a Leipzig:** se agrega el puesto `predica` (David o Javier, por defecto David) y la introducción la puede dar Oswaldo, Javier o David. En la Tabla salen «Intro.» y «Predi.».
- **Introducción (jue/dom):** tema en rueda de 5 (`INTROT`, `introTema`), los domingos con transmisión no hay introducción y el tema pasa al siguiente culto; ese domingo **no existe el puesto `pul`**: en el púlpito trabaja solo quien predica (el pastor), que ve la tarjeta «Púlpito · transmisión» con el preámbulo (`it.trPul` en `myItems`). Orden: saludo y preámbulo (intérprete) → video de la transmisión → testimonios y despedida (intérprete). `*_intro` se llama «Alemán/Inglés · saludo y preámbulo», `*_test` «… · testimonios y despedida» y no hay puesto `*_pred` (`slotsAt`). Al marcar o quitar una transmisión se acomoda el horario de ese domingo y se avisa a quien entra o sale (`transFix`); `transClean()` borra de los horarios guardados los puestos que ya no existen (corre cuando entra el admin o el pastor).
- **Preámbulos:** estudio bíblico = mismo preámbulo el martes y el sábado de la semana, rueda de 5 (`PRE_EB`); transmisión = rueda propia (`PRE_TR`); alabanza Lun/Mié/Vie = `preamb()`.
- **Gabriela:** ve «Alabanza (vas tú)» los Lun/Mié/Vie en que David no tiene labor (no se le asigna nada).
- **Fichas:** enlaces de Drive por enseñanza y por idioma. Todo el equipo de alemán ve el de alemán y todo el de inglés el de inglés (por reemplazos de último momento). Leipzig: solo el equipo de traducción; quienes viajan ven los dos.
- **Ofrendas:** «pareja 1 / pareja 2» y cada uno ve a su pareja (sin teléfono: el teléfono solo lo ve el admin). Quien tiene «Entrega de ofrendas» ve en su tarjeta, por grupo, «Pareja 1: A y B», «Pareja 2: C y D» (solo domingo) y «Guardan»; si un puesto de la pareja está vacío sale «falta una persona» en naranja (`.ofmiss`).
- **Avisos por cambios del admin:** solo en meses publicados y fechas futuras; se avisa a quien entra y a quien sale (asignar, Leipzig, volver a generar, quitar persona → `schedDiffNotify()`). «Volver a generar» no toca los días que ya pasaron.
- **«Llego tarde» de quien solo guarda ofrendas:** guardar es en medio del culto, así que el aviso (`late()`) no pide ayuda ni trae «Yo ayudo»; va al equipo de ofrendas y de púlpito de ese culto, al pastor y al admin, con «no hace falta reemplazo». En todo aviso de «llego tarde» (`late:true`), el **pastor, el admin o los de púlpito** tienen «Gracias por el aviso» (`late-thx`, `thxRow`): le llega a quien avisó «¡Gracias por el aviso! 🙏» y en el aviso queda «✓ X agradeció el aviso». Estos avisos no llevan «Ver ›». Los avisos viejos de quien solo guarda («(Ofrendas · guardan)», `grdOnly`) tampoco muestran «Yo ayudo».
- **Quitar persona:** se marca `deleted` (no se borra del arreglo), sale de las labores que vienen (se rellenan) y se borran sus filas en members, push_subs y private_info.
- **Sin disponibilidad no se asigna:** si el admin pidió la disponibilidad de un mes (`avReqs[ym]`) y la persona no la envió (`done[id]`), ese mes no se le asigna nada (`noAv()` en `why()`: «no envió su disponibilidad de este mes»). **Los pastores son la excepción** (pueden siempre). Tampoco se aplica a quien **no tiene cuenta en la app** (sin correo, p. ej. Tomasa, que guarda ofrendas; **Marion ya tiene cuenta** desde dic 2026): no pueden enviarla. El pedido en Mis días y los avisos del día 15 y 20 lo dicen (a los que no son pastor).
- **Preámbulo para todo púlpito:** los de púlpito ven el preámbulo sugerido los martes, sábados (estudio bíblico), domingos con transmisión **y los días de enseñanza (jue/dom: una sola sección «Enseñanza del culto» con el diseño de la tarjeta «Próxima enseñanza» de PC: título, filas Predica / Introducción y «Tema de la introducción», clases `.ttl/.trows/.trow/.ttema`)** aunque no les toque (`it.pre` en `myItems`; no sale si ese día predican o tienen `pul`): sección «Preámbulo sugerido» con etiqueta gris (sin dorado) y la nota «Este día no estás en el púlpito…»; quien sirve ese día lo sigue viendo como siempre (etiqueta dorada).
- **Quien tiene el puesto `predica`** (jueves antes de Leipzig, p. ej. David) ve como el pastor «Tu predicación» + «Preámbulo sugerido» dorado (tema e introducción).
- **Pastor (pastor + púlpito) en jueves y domingos:** ve todas las predicaciones en Labores. Donde predica: «Tu predicación» + «Preámbulo sugerido» dorado (tema de la introducción y quién la da). Donde predica David: tarjeta «Enseñanza del culto» (título, Predica: David, Introducción, tema) con `it.pastorView`.
- **Púlpito Lun/Mié/Vie (inicia / finaliza):** el generador prefiere dos personas distintas (+500 en `score` y en `refill` si ya tiene el otro puesto de púlpito ese día); la misma persona solo si no hay nadie más disponible. Cada día se llena al azar primero «inicia» o «finaliza». Además se reparte por semana: quien ya inició esa semana tiene +120 para volver a iniciar (igual con finalizar, +8 por cada vez en el mes) y, al terminar el día, si cambiar inicia↔finaliza repite menos, se cambian. David evita sobre todo el **viernes** (+300) y también lun/mié (+60) (`freeAlab`, para que Gabriela vaya a la alabanza; 17.6), pero se le pone si hace falta (si no hay otra persona para iniciar o finalizar).
- **Día elegido para interpretar la predicación (`predPref[ym]`, en Mis días):** el generador lo reserva **antes** de llenar los demás puestos (`genOnce`), así ese día la persona interpreta la predicación (y los testimonios) y ya no queda en la puerta ni en otra labor que no combine (p. ej. Carlos: puerta fija los domingos y preferido los jueves).
- **Puesto fijo manda:** quien tiene un puesto fijo ese día (`state.fixed`, p. ej. Carlos en la puerta los domingos) solo se pone en otro puesto si de verdad no hay nadie más (+1500 en `score`, `fixedOn`), y su día elegido de predicación no se reserva si cae en ese día.
- **Cargo «Interpreta predicación» (`predicacion`, área trad):** en cuanto alguien lo tiene (`predOn()`), solo quienes lo tienen interpretan la predicación (`de_pred`/`en_pred`, regla en `why()`); los testimonios siguen igual. Mientras nadie lo tenga, no hay restricción. «Elegir día de predicación» (`predPick`) solo les sale a ellos. Las predicaciones se llenan antes que puerta y ofrendas (`ORDER`).
- **Gabriela no interpreta la predicación cuando predica David** (`predNotWith:'david'`, regla en `why()` y en `mcp`: puesto `trP` y `as.predica` = esa persona; puesto por la migración `ruleFix4`). Junto con `introNotWith:'david'`, `maxOne` y `noSlots` de testimonios.
- **Entrega de ofrendas y micrófonos no se combinan** (17.8: se quitó `ent|mic` de `ALLOWED`, en app y `mcp`).
- **Introducción + testimonios:** la misma persona puede interpretar la introducción y los testimonios del mismo idioma (`combo`: `trI|trT`). Introducción + predicación sigue sin combinarse.
- **Al menos una predicación al mes:** en `score`, quien todavía no interpretó ninguna predicación ese mes tiene −200, y −300 más si también tiene «Entrega de ofrendas» (prioridad).
- **Intérpretes repartidos:** en `score`, +60 por cada día de esa semana en que ya interpretó y +80 por cada vez en el mes que ya hizo esa misma parte (intro/pred/test). Quien todavía no tuvo introducción en el mes: −150. Las introducciones se llenan antes que ofrendas y puerta (`ORDER`), así quien tiene «solo una labor por culto» (`maxOne`, p. ej. Gabriela) no queda siempre en ofrendas.
- **Cuenta de la computadora de sonido (`kiosk`):** persona `sonido` («Computadora de sonido», `admin:true, kiosk:true`, sin labores) con members `is_admin`. Entra con usuario **sonido** (el login acepta un nombre sin «@» y le agrega `@labores-berlin.pages.dev`). Tiene todo lo del admin **menos** la pestaña Personas y «Ver como»; no carga teléfonos ni correos (`isKiosk`/`applyPriv`), no hace `movePriv`, no recibe avisos de admin (`admins()`) ni cuenta en «todos» (`teamIds`, `invitees`). La contraseña la tiene la usuaria (no escribirla aquí). **Contraseña de cambios:** en esta cuenta se puede mirar todo, pero cualquier acción que guarde (todo lo que no está en `VIEWOK`/`KFREE`, y todo cambio de campo `data-c`; **los enlaces de Grabaciones `gr-*` quedan libres**, están en `KFREE`) pide primero una contraseña de cambios (`kioskPinSheet`); queda desbloqueada 15 min (`ui.kUntil`) y luego repite la acción. En el código solo está su huella SHA-256 (`KPH`, `sha256hex`), nunca la palabra; la sabe la usuaria. Es un candado de la app, no seguridad del servidor.
- **Pendientes y portadas (17.2):** `openReqs(p)`/`reqOpen` = reemplazos abiertos (puesto vacío, culto sin pasar; uno por puesto). `attnRows(p,all)` arma la franja «Necesita tu atención» (en PC arriba del panel `vDash`, `.dkattn`: reemplazos abiertos para admin/púlpito/pastor con «Ver en el horario» (`hor-day`), pedidos de reemplazo a mí, reuniones sin responder, introducción sin cita, disponibilidad; en celular, arriba de Labores, solo los reemplazos abiertos). `nextLine(p)` = «Próxima labor: …» / «Hoy colaboras en: …» bajo el saludo (celular y PC; `next-go` baja a esa tarjeta). La tarjeta del día de hoy lleva la etiqueta «Hoy» (`.hoy`). El panel de PC ya no tiene rótulo, frase de relleno ni contadores; los títulos van h1 → h2. Si las notificaciones están bloqueadas, Labores muestra una sola fila «Notificaciones bloqueadas · Cómo activarlas ›» que abre una hoja con los pasos (`pushHelpSheet`, `nb-open`). La **computadora de sonido** (`kiosk`) abre Labores en «Hoy en el culto» / «Próximo culto» + «Después» (`vKiosk`, `svcBoard`, usa `dayGroups` de Horario › Por día), también en PC (sin panel). En Horario de PC hay barra «N puestos por revisar · Siguiente» (`gap-next`, va al siguiente puesto vacío o con conflicto). Las celdas de días pasados en la Tabla son texto, no botones. Mi calendario: abreviaturas fijas (`CALAB`: Púlp, Pta, Son, Trad, Ofr, Mic; Trns, Pred, Alab, Leip), `aria-label` con la fecha y las labores, días pasados en gris (`.mcal .cd.past`). Domingo con transmisión: «Transm.» en la celda de púlpito de la Tabla. Menú ⋯ con línea entre navegación y cuenta (`.msep`). Mis días abre en el primer mes que todavía se puede cambiar.
- **Mes por defecto** (Horario y Mi calendario, `defaultMonth`): siempre el mes actual (antes saltaba al siguiente desde el día 21).
- **Grabaciones (`vGrab`, pestaña `grab`, `?go=grab`):** enlaces a los videos de cada culto ya pasado. Jue/Dom: «Introducción» y «Predicación» (domingo con transmisión: un solo «Culto (saludo y testimonios)»); Lun/Mié/Vie: «Alabanza»; Mar/Sáb: «Estudio bíblico» (opcional, sin «falta») (`grabSlots`). Ponen/cambian/quitan enlaces solo el admin (incl. la computadora `sonido`) (`canGrab`). **Solo las ven pastor, púlpito y admin** (`seeGrab`; los demás no tienen la pestaña ni el enlace); ven solo los cultos que tienen enlace. Enlace de Google Drive (`/file/d/<id>`) → «Ver» + «Descargar» (`uc?export=download`); otro → «Ver y descargar». Solo URLs http/https (`okUrl`). Lista por mes, 2 meses + «Ver anteriores»; los editores ven además los cultos de los últimos 21 días sin enlace. En la barra solo para la computadora de sonido; pastor/púlpito/admin en el menú ⋯, en PC en Accesos rápidos y al final de Labores («Grabaciones de los cultos»). Sin avisos al celular.
- **«Sí puede este día» (`pk-free`, en el selector de Horario):** si la persona asignada tiene esa fecha en `blocked` (no la puede desmarcar porque el mes ya tiene horario), el admin la quita con este botón y desaparece la advertencia. Si la asignada no envió su disponibilidad del mes (`noAv`), sale en su lugar «Sí puede este mes» (`pk-av`: marca `avReqs[ym].done[id]`).
- **Guardar ofrendas: reemplazo fijo que confirma** (18.5): cada persona que guarda tiene su pareja en `p.grdSub` (Marion → Denisse, Tomasa → Gabriela, Valery → Roxana; migración `grdPair`, puesto también por SQL el 13 dic; Roxana recibió el cargo `guardar_sup`). Si la principal pone «No puedo ir» (`outReq`), ya **no** se asigna sola: se crea un pedido (`reqs[]` con `grd:true`, `cands:[reemplazo]`) y el reemplazo recibe aviso + push «¿Puedes guardar las ofrendas?» con «Sí, yo voy / No puedo»; el equipo de ofrendas/púlpito, el admin y los pastores reciben «Se le pregunta a X (su reemplazo)». Al confirmar (`accept`), si tenía otra labor en ese culto que no combina, se le libera y se rellena. Si dice que no: «Nadie pudo reemplazar…» al admin y pastores; si el reemplazo no puede ese día (`grdSubFor` = null): aviso directo para que asignen. Sin `grdSub` sigue lo de antes (`forceGrd`, automático). **Al generar (18.6)** guardar va primero (`genOnce`, antes de las demás labores): cada principal con `grdSub` en su puesto y, si no puede ese día, su reemplazo fijo; `refill`/`forceGrd` prefieren también al reemplazo fijo de la principal que falta (`grdRank`, −500).
- **Quién predica en el horario** (18.0): jue/dom, `preacherOf(d)` (el pastor de púlpito; si hay puesto `predica`, ese puesto ya sale) → fila fija «Predica» arriba del grupo Púlpito en Por día (`dayGroups`, también en domingos con transmisión y en la computadora de sonido) y «· Predica: X» en la tarjeta del día de PC (`dayCard`).
- **El pastor recibe todos los avisos del admin** (17.9): `admins()` en app.js = admin (sin `kiosk`) + pastor; igual en `push` (cierre de disponibilidad, «borró su cuenta», «Aún no hay reemplazo»). El pastor sigue sin ver Personas.
- **«Ver como»:** solo para mirar; las acciones que guardan están bloqueadas (`VIEWOK`).

## Notificaciones automáticas (hora de Berlín)

| Cuándo | A quién | Abre |
|---|---|---|
| Diario 8:00 | Quien sirve hoy / reunión hoy | Labores |
| Diario 20:30 | Quien sirve mañana / reunión mañana | Labores |
| Lun–Mié 8:00 | Pastor: fichas o títulos que faltan | `?go=ens` |
| Vie 15:00 (Sáb 15:00 si no respondió) | Pastor: ¿hay transmisión? con botones Sí/No | `?tr=fecha` |
| Mié 10:00 y Jue 16:00 / Vie 10:00 y Sáb 16:00 | Introducción del jue / dom: poner cita | `?go=ic&d=fecha` |
| Día de culto 18:00 (sáb 17:00, dom 8:00) | Admin y pastor: reemplazos que siguen sin resolver («Aún no hay reemplazo», `openReqReminder`, mismo criterio que `openReqs`; solo meses publicados) | Horario › Por día (`/?n=`) |
| Mié y Vie 17:00 antes de Leipzig | Todos menos viajeros y los que ya dijeron «Yo iré» | `?go=lz` |
| Día 15 / 20 / 23, 10:00 | Pedir disponibilidad / recordar / cerrar (admin) | `?go=disp` / `?go=hor` |

**Avisos en la app:** solo se muestran los de la **última semana** (`nRecent`, en la campana, Labores, panel de PC y contadores). Los de «X no puede ir…» guardan `req` (los viejos se reconocen por el texto, `nReqDone`): si ya hay reemplazo no llevan «Ver ›» sino «✓ Ya hay reemplazo»; si el culto pasó sin reemplazo, sin botón. En PC el cuadro «Avisos» está plegado (`dkn`, se recuerda en el aparato con `lb-dkn`), muestra «N sin leer» y una flecha del tamaño del título (`.dknchev`, gira al abrir); sin «Ver todos» (la campana ya lo hace).
Los avisos que manda la app llevan `?n=<id del aviso>`. Tocar un aviso (en la app o en el celular) lleva a la acción (`goFor()` / `nGo()`). Para admin y púlpito (`canSeeAll`), los avisos de «X no puede ir / reemplaza a / Nadie pudo reemplazar» (o de un día sin labor propia) abren **Horario › Por día en esa fecha** (`g.hor`: `ui.view='cards'`, `ui.hw`, `ui.hd`; en PC baja a la tarjeta `[data-hday]`). Los demás van a su tarjeta en Labores.
**Diagnóstico de avisos:** Ajustes › Notificaciones (`notifCard`) muestra el estado de ESE aparato (instalada / permiso / registrado) y «Enviarme un aviso de prueba» (`pushTest`, usa el modo `send` hacia uno mismo y dice a cuántos aparatos se envió). Si el permiso está dado pero el aparato no quedó registrado (`ui.subFail`), en Labores sale «Reactivar notificaciones».
iPhone: en `sw.js` solo opciones básicas de notificación (vibrate/renotify/actions rompían iOS). En iPhone se agrega aire arriba (`.ios .wrap`, clase puesta en `app.js`) porque el sistema difumina una franja bajo la barra de estado.

## Privacidad (DSGVO)

- Aceptación obligatoria del aviso (`privacy.js`, versión `PRIV_V`) antes de usar la app.
- «Borrar mi cuenta» en Ajustes → modo `delete-me`.
- Teléfono, correo y disponibilidad: solo los ve el admin. No mostrar datos personales de más.
- Supabase en la UE; DPA de Cloudflare guardado en la app (sección solo admin); VVT en un documento aparte.

## Convenciones de UI (las pidió el usuario)

- **Lenguaje:** nunca «te toca» (suena a obligación); se dice **«colaboras en…»** («Hoy colaboras en: Sonido», «ahora colaboras en…», «ya no colaboras en…»), en la app y en los avisos al celular.
- Tamaños de letra según buenas prácticas: texto principal 16 px, notas 15 px, secundario 14 px (en las tarjetas de Labores: títulos 17–18, texto 16, secundario 14–15); señales ✓ y «!» de 16 px y puntos de aviso de 8 px, discretos, etiquetas en mayúsculas y números de aviso nunca menos de 12 px. Áreas táctiles ≥ 44 px (enlaces ≥ 40 px).
- **Tarjetas de Labores (`itemCard`, diseño «C»):** cabecera (fecha, culto, chips); arriba un cuadro dorado `todoBox` con lo que prepara esa persona según su labor (Tu predicación · Tu introducción con ✓/! de cita y testimonio · Tu interpretación con las fichas); debajo secciones con etiqueta (`isec`: Preámbulo sugerido de alabanza y estudio bíblico —sin cuadro dorado, solo la etiqueta en dorado—, Enseñanza del culto, Introducción, Tu pareja, Transmisión, Leipzig, Reunión). Las notas de `myItems` son objetos `{l, h}`.
- **Recordatorio de la introducción (`introPend`/`introNag`):** a quien da la introducción **ese mismo día** y le falta la cita o el enlace del testimonio (los dos no obligatorios pero recomendados; **no hay** botón «No tengo testimonio»): un solo aviso amarillo arriba de Labores (el más próximo), número rojo en la pestaña y en el ícono de la app (`appBadge`, Badging API) y «!» amarillo pequeño en la tarjeta.
- **Transmisión internacional:** en la tarjeta va primero, en un cuadro azul destacado (`.trbox`, «Hay transmisión internacional» + enlace/hora). La ven púlpito y los intérpretes que sirven ese domingo; **el enlace y los datos de la transmisión son privados: solo los ven el pastor, el admin y los de púlpito** (los intérpretes solo ven que hay transmisión, también en Predicaciones). El preámbulo de la transmisión: para el pastor, sección con etiqueta dorada; para los intérpretes, cuadro dorado «Interpretas el saludo y el preámbulo» (antes del video) o «Interpretas los testimonios y la despedida» (después del video).
- **Tarjeta según el puesto:** quien predica ve en el cuadro solo el título de su predicación; el intérprete de la introducción ve «Interpretas la introducción» (quién, tema, cita, testimonio); el de predicación o testimonios ve «Interpretas la predicación» (título, quién predica, fichas como enlace simple, sin ✓). El enlace del testimonio de la introducción lo ve SOLO quien interpreta la introducción. Los avisos de un culto que ya pasó no se muestran ni cuentan (`nLive`; la fecha sale de `date`, `go.d` o del texto, con `nDate`). En la agenda de PC los días pasados quedan grises y sin tarjeta.
- **Pestaña Leipzig (`vLz`, ícono de ubicación):** aparece para todos mientras haya visitas por venir (`lzNext`). Cada visita, **en este orden**: título «Visita a Leipzig · Sábado, 12 de diciembre», Predicación (o «Por definir»), fichas (solo traducción y viajeros, `lzLangs`) y al final, separado por una línea, quiénes van y los botones «Yo iré» / «No iré» (separados 16 px, `.lzbtns`; igual orden en `lzAdmin`). El aviso de invitación abre esta pestaña. **Respuesta** (`lzRsvp`, igual en la invitación de Labores, la pestaña, la ventana del calendario y `lzAdmin`): «Yo iré» / «No iré»; respondido: «✓ Vas a ir · Ya no puedo» o «No irás · Cambiar». «No iré» guarda `leipzig[].no[]`: se oculta la invitación de arriba y ya no le llega el aviso de invitación (`leipzigInvite` excluye `no`). Arriba hay dos botones **«Visitas | Calendario»** (`ui.lzv`): Calendario (`lzCal`) muestra el año (flechas `ui.lzy`, 12 meses con cuántas visitas hay, `ui.lzm`), el mes elegido día por día (sábados con visita en borde dorado, «Vas» en verde) y la lista de todas las visitas del año; tocar un día abre `lzSheet` (predicación, fichas, quiénes van, «Yo iré»; pastor/admin en un sábado libre: «Agregar visita este sábado», `lz-addd`). **Quien dijo «Yo iré» o viaja** ve la visita en Mi calendario (etiqueta dorada «Viaje», en la lista «Vas a Leipzig», `it.lz` en `myItems`) y en su calendario del teléfono (ICS: evento de todo el día «Visita a Leipzig»; en `*todos` salen todas). **Pastor y admin** ven siempre la pestaña y en ella administran las visitas (`lzAdmin`: arriba la tarjeta «Agregar visita» con campos con etiqueta «Fecha (sábado)» y «Predicación (opcional)», debajo «Administrar visitas» con cada visita en su propia tarjeta; crear con solo la fecha, editar predicación, fichas, quitar, «Yo iré»); ya no están en la pestaña Predicaciones. Leipzig ya **no** sale en Predicaciones.
- **Pestañas «Mi calendario» (antes «Calendario») y «Predicaciones» (antes «Pastor», `ens`, solo pastor y admin; etiqueta con guion suave `Predica\u00ADciones` para que quepa). Lista de predicaciones (`cronograma`):** los intérpretes (alemán e inglés; los de inglés también los jueves, aunque no tengan puesto) ven en cada enseñanza la ficha de su idioma y la **Introducción** (quién, tema, cita; sin el enlace del testimonio). «Predica: X» va justo debajo del título; en la lista del pastor solo se muestra quién predica (no la introducción). Leipzig (en la pestaña Leipzig, para pastor y admin): solo las visitas que vienen; cada una se titula «Visita a Leipzig · Sáb 12 dic» y debajo van los campos «Predicación» (lápiz, puede quedar vacía = «Por definir») y las fichas. **Para crear una visita solo hace falta la fecha, que debe ser sábado** (no se repite fecha ni se aceptan pasadas); la predicación es opcional.
- **«Enlace erróneo o faltante» (`linkRep`, `.rep>.linkbtn`):** en color tomate (`--tomato`) para que se vea.
- **Enlaces externos (`xlink`):** texto que dice qué es («Ficha en alemán», «Ver el testimonio»), subrayado y con flecha ↗; nunca «LINK / Abrir». Si falta: punto rojo + «falta» + botón «Agregar enlace».
- **Pestaña Predicaciones (pastor/admin):** arriba de todo va «Transmisiones internacionales»; después avisos de fichas, pendientes y enseñanzas.
- **Pestaña Predicaciones (pastor), enseñanzas:** una línea dorada (`.tsep`) separa la lista de «Agregar»; título + lápiz; debajo, en una línea, la fecha a la izquierda y las acciones (fijar, subir/bajar, quitar) pequeñas a la derecha.
- **Menú ⋯ (`menuSheet`) con pestañas (`menuTabs`):** al admin, Predicaciones, Mis días y Leipzig no le salen en la barra sino en el menú ⋯ (su barra: Labores, Mi calendario, Horario, Personas). A los de púlpito que no son admin, Horario va en el menú ⋯, y si no son pastor también Predicaciones (el pastor sigue viendo Predicaciones en la barra). Igual en celular y PC.
- **Mis días (`vDisp`):** la pestaña solo aparece mientras hay un pedido de disponibilidad abierto (`avPending`, del 15 al cierre); siempre se puede abrir desde el menú del perfil («Mis días para servir»). Los meses que ya tienen horario (publicado o borrador) quedan bloqueados, solo para mirar, con el aviso de usar «No puedo ir». Solo se piden los días en que la persona puede ser necesaria según sus labores (`needDays(p)`: p. ej. ofrendas solo jue/dom; intérpretes jue/dom más mar/sáb (estudio bíblico, donde suele haber interpretación aunque el horario no tenga ese puesto); respeta `onlyPastor`, `noPastor`, `excl`, `noSlots`); los demás días no salen en los interruptores y en el calendario quedan como número suelto sin cuadro. 1) «Mis días de la semana» (interruptores fijos, `p.days`); 2) «Fechas en que no puedo»: un calendario por mes (`ui.dm`, flechas, días pasados bloqueados) que marca `p.blocked`; colores: blanco = puedo, naranja relleno y tachado = no puedo, gris tachado = día de la semana en «No puedo» (no se toca desde el calendario); leyenda debajo. Si el admin pidió la disponibilidad de ese mes (`avReqs`), arriba sale el pedido y abajo «Enviar mi disponibilidad» (`av-done`). En Labores, «Marcar mis días» lleva a esta pestaña (ya no hay calendario dentro de Labores ni lista con campo de fecha).
- **Intérpretes, jueves y domingos:** todo intérprete (alemán, inglés o los dos) ve en Labores cada jueves y domingo (sin transmisión) la tarjeta «Enseñanza del jueves/domingo» (título, quién predica, fichas de todos sus idiomas) e «Introducción», aunque no tenga labor ese día (`it.info` en `myItems`). En sus tarjetas y en Predicaciones sale además **«Quién interpreta»** (`tradTeam`: por idioma, introducción · predicación · testimonios; «tú» si es la persona; solo meses visibles).
- **Mi calendario › Mi mes:** al tocar un día de la cuadrícula se abre una ventana (`calSheet`, `ui.calPop`) con lo que toca ese día; ya no se muestra debajo. botones «Calendario | Lista» (`ui.cv`, se recuerda en el aparato). La lista es compacta (una fila por cada culto del mes con labor, también los pasados en gris; hoy con el número en dorado: día, hora, culto y labores en texto), sin detalles ni botones.
- **Horario en celular (`horMobile`, <1024 px; en PC sigue la tabla grande):** «Organización del mes» plegada en una fila; barra «N puestos por revisar · Ver/Siguiente» (`gap-go`); dos vistas (al entrar a Horario siempre abre **Por día** en el próximo culto; en PC sigue la Tabla): **Por día** (semana con flechas `ui.hw`, 7 botones de día `ui.hd`, el culto completo agrupado por equipo, tocar un nombre abre el selector) y **Tabla** compacta (nombres abreviados con `shortNames()`, cabe sin deslizar; tocar una celda lleva a ese día).
- «No puedo ir» y «Llego tarde» quedan siempre visibles en cada tarjeta (no esconderlos en un menú), pero como acciones discretas: fila al pie con línea fina, enlaces de texto gris con ícono (`.acts.quiet` / `.qa`), no botones grandes.
- En PC, junto al título «Labores Berlín» del menú lateral sale la versión (`.sver`, «v18.6», toma `APPV`); es el único lugar en PC (en celular sale solo en Ajustes, `.ver`).
- Espaciado en pasos de 8 px; **16 px entre contenido y botones**.
- Una acción principal por pantalla; lo poco usado o delicado en menú ⋯ o con confirmación.
- Estado como etiqueta (● Publicado / ● Borrador), filas que dicen cómo va («2 de 22 enviaron ›»).
- Hojas que suben desde abajo en el celular, centradas en PC.
- Lo pasado se oculta o queda gris y bloqueado.
- Confirmar lo que pasó con un mensaje corto (`ui.flash`): sale siempre como aviso flotante abajo (`.toast`, 5 s), también en Labores (antes en Labores se convertía en un banner arriba de todo y no se veía). Tras «Llego tarde»: «Listo, tu aviso se envió a N personas…» y en la tarjeta queda fijo «✓ Avisaste que llegas tarde (hace X)» con quién ayuda o quién agradeció (`lateSent`, `.latesent`). **Toda acción que guarda debe confirmar con `ui.flash`** (revisado el 1 dic: mensajes, reuniones, publicar/despublicar, pedir disponibilidad, enseñanzas, transmisiones, fichas, fotos, personas, reemplazos…). Los campos que se guardan al cambiar (`data-c`) confirman al final del manejador de `change` («Guardado.», etc., usando `fl0` para no repetir un aviso anterior). No hace falta en interruptores o toques que se ven cambiar al instante (días de Mis días, subir/bajar enseñanzas, abrir/cerrar).
- **Reuniones:** al responder, los botones «Asisto / No puedo» se reemplazan por la respuesta («✓ Listo, asistes. ¡Te esperamos!» o «Avisaste que no puedes asistir») con «Cambiar» (`ui.rsvpEd`). Nunca dejar dos botones iguales después de responder. Quien respondió «Asisto» ya no ve la tarjeta arriba: la reunión pasa a la tarjeta de ese día en Labores (sección «Reunión» con «✓ Asistes · Cambiar»; si ese día no tiene labor, sale una tarjeta «Sábado · Reunión 13:00») y a la lista del Calendario. Quien dijo «No puedo» ve arriba solo una línea con «Cambiar». La reunión desaparece cuando pasa su fecha; los «Mensajes del mes» se ven todo el mes para el que se escribieron (y desde el día 21 también los del mes siguiente, `misMsgs` con `nextYm()`; no depende de `defaultMonth`). **Pastor, admin y púlpito** ven en la reunión (tarjeta del día en Labores y al tocar el día en Mi calendario) quiénes asisten, quiénes no pueden y «Sin responder (n)» plegado (`meetWho`). Cada mensaje tiene «Entendido» (`msg-ok`, guarda `msgs[].seen[]`): lo oculta solo para esa persona; «Ver mensajes leídos (n)» los vuelve a mostrar. Cada mensaje tiene además una **✕** arriba a la derecha (`msg-hide`, guarda `msgs[].hid[]`) que lo cierra para siempre para esa persona (ni en «leídos» ni en Mi calendario).
- Editar con lápiz junto al texto; acciones de fila juntas (mover en grupo, quitar aparte y en naranja).
- Buscador en listas largas (sin tildes ni mayúsculas, `normQ`).
- Funcionar bien en celular y en PC (menú lateral ≥ 1024 px). **Todo cambio debe verse igual en los dos** (Labores en PC es `vDash`/`dkAgenda`).
- Modo oscuro: sobre fondos claros (azul claro `--navy`, `--ink`) la letra va oscura (`--on-navy` / `--bg`), nunca blanca.

## Forma de trabajar (la pidió la usuaria, 26 nov)

- **Fable = arquitecto, Opus = quien implementa.** Para cambios que no son de una línea: primero un agente con `model: "fable"` (tipo Plan) diseña el cambio (qué funciones tocar, reglas, casos borde, cómo probar); luego Opus lo implementa, prueba y publica. Los arreglos mínimos (un texto, un color) se hacen directo.
- **Skill «impecable» (impeccable, github.com/pbakaus/impeccable, v4.11.1, Apache 2.0):** instalado en el proyecto en `.claude/skills/impeccable` (+ sus agentes en `.claude/agents/impeccable-*.md`); se carga solo en sesiones nuevas. **Usarlo siempre en cambios visuales** (`/impeccable polish|critique|audit …`), respetando las «Convenciones de UI» de arriba (mandan las de la usuaria). Sin hooks automáticos ni motor de detección (el motor se baja de GitHub releases y los hooks no se permitieron en el entorno de la nube).

## Pruebas

La única prueba automática es `tools/test_reglas.ts` (dentro de `tools/revisar.sh`). Lo demás se prueba con **Playwright (Python)** cargando `public/` con un Supabase falso y datos de prueba, ejecutando acciones con `page.evaluate` y sacando capturas (390×844 celular, 1440×1000 PC). Patrón útil: `ui.viewAs='<id>'; resolveMe(); ui.tab='mis'; render()` para ver la app como otra persona. Para la función: quitar los `import`, transpilar con esbuild y correr con un cliente Supabase falso, simulando horas (`run('2026-11-13T14:00:00Z')`).

## Estado actual y cómo seguir en un chat nuevo (26 nov 2026)

- **Versión publicada:** ver «Cómo publicar» (APPV / version.json / CACHE). Función `push`: ver «Pendientes» (versión y SHA-256).
- **Diciembre 2026 está en borrador.** Después de los cambios del generador (13.1–14.0: púlpito inicia/finaliza, intérpretes, Carlos en la puerta los domingos, Marion/Tomasa, Gabriela) el admin debe ir a **Horario › diciembre › «Volver a generar»**, revisar y **publicar**. Volver a generar borra los cambios hechos a mano en ese borrador.
- **Cargo «Interpreta predicación» en producción:** lo tienen Carlos, Leidy, Valery, Denisse, Mafe, Roxana y Gabriela (Gabriela se agregó por SQL el 22 nov a pedido de la usuaria). Katherine NO lo tiene.
- **Datos de producción que importan:** Javier y Roxana tienen `pastor:true`. Tomasa (guarda ofrendas) no tiene cuenta en la app (sin correo); Marion sí tiene cuenta (members + private_info). Gabriela tiene `maxOne` (una labor por culto) y es suplente de guardar (`guardar_sup`). Carlos: puerta fija los domingos (`state.fixed.puerta[0]`). Sonido fijo por día en `state.fixed.sonido`. Visitas a Leipzig: 7 nov, 28 nov, 12 dic, 26 dic.
- **Acceso a producción desde Claude Code:** el token de Supabase (`sbp_…`, cuenta) está guardado como secreto del entorno `labores-Berlin-IDMJI` para `api.supabase.com`; se usa con `-H "Authorization: Bearer proxy-injected"` (el proxy pone el real). Consultas: `POST https://api.supabase.com/v1/projects/hooqurezzjbzcgjtuqnn/database/query` con `{"query":"…"}` (la columna `app_state.json` es texto: leer con `json::jsonb`, escribir con `::text` y `version=version+1`). Si responde «JWT could not be decoded» o «Invalid access token», el token venció: pedir uno nuevo (Supabase › Account › Access Tokens, empieza con `sbp_`) con el formulario de credenciales, nunca por chat. **Cambiar datos de producción solo si la usuaria lo pide.**
- **Pruebas (cómo rehacer el banco de pruebas):** una página que carga `public/` con un Supabase falso (`window.supabase.createClient` devuelve un cliente en memoria con `app_state` sembrado de un JSON de prueba con ~22 personas), servida con `page.route` de Playwright (Node, `require('playwright')`), reloj fijo con `page.clock.install`, y `page.evaluate` para ejecutar acciones (`generate('2026-12')`, `late(d,msg)`, clic en `[data-a=…]`). Para ver como otra persona sin bloqueos de «Ver como», poner antes `window.__PID='<id>'` (lo usa el cliente falso como sesión). Capturas: 390×844 celular, 1440×1000 PC. El banco anterior vivía en el scratchpad (se pierde entre sesiones).
- **Paleta de colores:** tokens en `:root` de `index.html` (`--bg #f2f4f8`, `--surface #fff`, `--ink #141d33`, `--muted #5a6377`, `--line #dde2eb`, `--navy #1d2c66`, `--gold #b8921c`, `--warn #a54a17`, `--ok #196a3f`, `--tomato #c43a22`, `--red #d33b3b`; equipos `--a-pul/puer/son/trad/ofr/mic`, `--a-son #146a68`, `--a-trad #8a5208`); modo oscuro redefine todos. **`--gold` es para bordes, fondos y puntos; el dorado como TEXTO va con `--gold-ink`** (`#7a5f0c`, oscuro `#dfbe55`, ≥4,5:1). Todo texto ≥4,5:1 en los dos modos (17.2). Anillo de foco: `--gold-ink`.
- **Cómo trabaja la usuaria:** escribe en español, a veces con audio transcrito (frases cortadas): interpretar la intención y, si una regla nueva cambia el horario, probar con datos parecidos a los reales antes de publicar. Publicar directo y contestar corto: qué cambió y qué tiene que hacer ella (p. ej. «Volver a generar»).

## Pendientes

- [x] `seguridad.sql` aplicado y función `push` desplegada (versión 55 en Supabase, SHA-256 `743570ef…be879565f`, 10 dic 2026: el pastor recibe los avisos de admin; la 54 agregó «Aún no hay reemplazo»). Los teléfonos y correos pasan a `private_info` la próxima vez que David abra la app.
- [x] (15 nov) Llamada de pg_cron con `timeout_milliseconds := 60000` (aplicado en Supabase y en `push.sql`): antes superaba los 5 s y no se veía la respuesta. Los resultados quedan en `net._http_response`.
- [ ] Pendiente de seguridad: cualquier miembro todavía puede escribir horarios y avisos en el estado compartido (se puede recuperar con `app_state_history`); separarlo en tablas lo resolvería del todo.

- [ ] Borrar el proyecto viejo de Cloudflare `labores-berlin-idmji` (fin de noviembre). Después, borrar `public/go.js`, su `<script>` en `index.html` y su entrada en `SHELL` de `sw.js`.
- [ ] Quitar el nombre de la iglesia del documento VVT.
- [ ] Ver quién no activó notificaciones.
- [ ] A futuro: si la app crece, migrar a React + Vite y separar `app_state` en tablas.

## No hacer

- No poner el nombre de la iglesia ni «idmji».
- No escribir contraseñas ni claves en el código ni en el chat.
- No desactivar la verificación de identidad dentro de la función.
- No hacer `git push --force` ni reescribir historia.
- No avisar a los hermanos por meses en borrador.


## Antes de instalar skills o plugins

Antes de instalar cualquier skill, plugin o servidor MCP de terceros, pásale SkillSpector (NVIDIA) y explica el resultado en español sencillo antes de seguir:

```bash
skillspector scan <enlace de GitHub o carpeta> --no-llm
```

- Si `skillspector` no está instalado (por ejemplo, en una sesión en la nube), instálalo primero: `uv tool install --python 3.13 git+https://github.com/NVIDIA/skillspector.git` o, sin uv, `pip install git+https://github.com/NVIDIA/skillspector.git` (necesita Python 3.12 o 3.13).
- La nota total exagera: mira en qué archivos están los hallazgos. Los de documentación, traducciones, pruebas y benchmarks no se ejecutan; los que importan son los de skills, comandos, hooks y scripts que corren al usarlo.
- Di si algo de lo que se ejecuta manda datos fuera, lee claves o archivos personales, o esconde instrucciones.
- Si hay un hallazgo serio en lo que se ejecuta, no lo instales hasta que te lo aprueben.
- Si SkillSpector no se puede instalar o falla, avisa en vez de instalar sin revisar.
