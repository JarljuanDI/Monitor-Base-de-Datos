/**
 * Diagnóstico del driver de Oracle contra una instancia real.
 *
 * Existe porque este driver se escribió sin una base Oracle delante: en vez
 * de entregar código y confiar, el código trae consigo cómo comprobarse.
 *
 *     cd api
 *     DATABASE_URL='oracle://sentinel_ro:clave@host:1521/servicio' npm run probar:oracle
 *
 * Ejecuta cada consulta por separado y dice, una por una, si funciona, si
 * falta un GRANT —con el GRANT exacto que hay que pedir— o si el error es
 * otro. Después llama a cada método del driver y enseña lo que devuelve,
 * para que puedas mirar si los números tienen sentido.
 *
 * **No cierra ninguna sesión.** `killSession` se describe pero no se
 * ejecuta: un script de diagnóstico no mata nada en una base ajena.
 */

import { config } from '../config.js'

const url = process.argv[2] ?? config.databaseUrl

if (!url) {
  console.error(
    'Falta la URL. Úsalo así:\n' +
      "  DATABASE_URL='oracle://usuario:clave@host:1521/servicio' npm run probar:oracle\n" +
      '  o bien: npm run probar:oracle -- oracle://usuario:clave@host:1521/servicio',
  )
  process.exit(1)
}
if (!/^oracle:/i.test(url)) {
  console.error(`La URL tiene que empezar por "oracle://". Recibí: ${url.split('://')[0]}://…`)
  process.exit(1)
}

let CONSULTAS, PERMISOS, createOracleDriver, parseOracleUrl
try {
  ;({ CONSULTAS, PERMISOS, createOracleDriver, parseOracleUrl } = await import(
    '../drivers/oracle.js'
  ))
} catch (err) {
  console.error(
    `No se pudo cargar el driver: ${err.message}\n` +
      '¿Instalaste las dependencias?  cd api && npm install',
  )
  process.exit(1)
}

const linea = '─'.repeat(72)
const verde = (s) => `\x1b[32m${s}\x1b[0m`
const rojo = (s) => `\x1b[31m${s}\x1b[0m`
const ambar = (s) => `\x1b[33m${s}\x1b[0m`
const gris = (s) => `\x1b[90m${s}\x1b[0m`

const resultados = { ok: 0, permisos: 0, errores: 0 }
const grantsQueFaltan = new Set()

/* ------------------------------------------------------------------ */

const oracledb = (await import('oracledb')).default
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT
oracledb.fetchAsString = [oracledb.CLOB]

const cfg = parseOracleUrl(url)
console.log(`\n${linea}`)
console.log(`  Diagnóstico de Sentinel DB contra Oracle`)
console.log(`  ${cfg.user}@${cfg.connectString}`)
console.log(linea)

let conn
try {
  conn = await oracledb.getConnection(cfg)
  conn.callTimeout = 15_000
} catch (err) {
  console.error(`\n${rojo('No se pudo conectar')}: ${err.message}\n`)
  console.error('Pistas según el error:')
  console.error('  ORA-12154 / ORA-12541  el host, el puerto o el servicio no son esos')
  console.error('  ORA-01017              usuario o contraseña incorrectos')
  console.error('  ORA-28000              la cuenta está bloqueada')
  console.error('  NJS-510                no hay ruta hasta el host (cortafuegos, VPN)\n')
  process.exit(1)
}

/* ------------------------------------------------------------------ */
/* 1 · Cada consulta por separado                                       */
/* ------------------------------------------------------------------ */

console.log('\n1 · Consultas, una por una\n')

for (const [nombre, sql] of Object.entries(CONSULTAS)) {
  const etiqueta = nombre.replace(/_SQL$/, '').toLowerCase().padEnd(16)
  const t0 = Date.now()
  try {
    const res = await conn.execute(sql)
    const n = res.rows?.length ?? 0
    const ms = Date.now() - t0
    resultados.ok++
    const aviso = n === 0 ? ambar('  0 filas — ¿aplica en tu instancia?') : ''
    console.log(`  ${verde('OK  ')} ${etiqueta} ${String(n).padStart(3)} filas  ${gris(`${ms} ms`)}${aviso}`)
  } catch (err) {
    const m = String(err.message).split('\n')[0]
    if (/ORA-00942|ORA-01031/.test(m)) {
      resultados.permisos++
      grantsQueFaltan.add(PERMISOS[nombre] ?? nombre)
      console.log(`  ${ambar('FALTA')} ${etiqueta} ${gris(m)}`)
      console.log(`        ${gris('→ ' + (PERMISOS[nombre] ?? ''))}`)
    } else {
      resultados.errores++
      console.log(`  ${rojo('ERROR')} ${etiqueta} ${m}`)
    }
  }
}

await conn.close()

/* ------------------------------------------------------------------ */
/* 2 · Los métodos del driver, con sus datos                            */
/* ------------------------------------------------------------------ */

console.log('\n2 · Lo que devuelve el driver\n')

const driver = createOracleDriver(url)
const muestra = (v) => JSON.stringify(v, null, 2).split('\n').map((l) => `      ${l}`).join('\n')

async function probar(nombre, fn, resumen) {
  try {
    const r = await fn()
    console.log(`  ${verde('OK  ')} ${nombre}`)
    console.log(gris(resumen(r)))
    return r
  } catch (err) {
    resultados.errores++
    console.log(`  ${rojo('ERROR')} ${nombre}: ${String(err.message).split('\n')[0]}`)
    return null
  }
}

const salud = await probar('health()', () => driver.health(), (r) =>
  [
    `      motor: ${r.driver} · RAC: ${r.rac ? 'sí' : 'no'} · ok: ${r.ok}`,
    ...(r.instances ?? []).map(
      (i) => `      nodo ${i.id}: ${i.name} en ${i.host} · ${i.status} · ${i.version}`,
    ),
    r.note ? `      nota: ${r.note}` : '',
  ]
    .filter(Boolean)
    .join('\n'),
)

await probar('metrics()', () => driver.metrics(), (r) => {
  const c = r.current ?? {}
  return [
    `      latencia media: ${c.mean ?? '—'} ms   CPU: ${c.cpu ?? '—'} %   memoria: ${c.mem ?? '—'} %`,
    `      sesiones: ${c.connections ?? '—'} de ${c.maxConnections ?? '—'}   bloqueadas: ${c.blocked ?? '—'}   deadlocks: ${c.deadlocks ?? '—'}`,
    `      sesiones activas medias: ${c.activeSessions ?? '—'}   carga del SO: ${c.osLoad ?? '—'}`,
  ].join('\n')
})

await probar('sessions()', () => driver.sessions(), (r) => {
  const bloq = r.filter((s) => s.state === 'Locked')
  const cab = `      ${r.length} sesiones · ${bloq.length} bloqueadas`
  const filas = r.slice(0, 5).map(
    (s) =>
      `      ${s.id.padEnd(14)} ${String(s.user ?? '').padEnd(14)} ${s.state.padEnd(8)} ${s.duration}s  ${(s.query ?? '').slice(0, 40)}`,
  )
  const extra = bloq.length
    ? [`      bloqueo: ${bloq[0].id} espera a ${bloq[0].waitFor} sobre ${bloq[0].lockedTable ?? '?'}`]
    : []
  return [cab, ...filas, ...extra].join('\n')
})

await probar('slowQueries()', () => driver.slowQueries(), (r) =>
  [
    `      ${r.length} consultas`,
    ...r
      .slice(0, 3)
      .map(
        (q) =>
          `      ${String(q.avgMs).padStart(9)} ms media · ${String(q.calls).padStart(7)} llamadas · ${q.cpuLoad}% · ${(q.pattern ?? '').slice(0, 44)}`,
      ),
  ].join('\n'),
)

await probar('storage()', () => driver.storage(), (r) =>
  [
    `      tablespaces: ${r.tablespaces.length}   diskgroups ASM: ${r.volumes.length}   objetos grandes: ${r.largest.length}`,
    ...r.tablespaces
      .slice(0, 4)
      .map(
        (t) =>
          `      ${String(t.name).padEnd(22)} ${String(t.usedGB).padStart(9)} / ${t.totalGB ?? '—'} GB`,
      ),
    r.fra
      ? `      FRA: ${r.fra.usedGB} de ${r.fra.totalGB} GB · retención ${r.fra.retentionDays ?? '—'} días · ${r.fra.components.length} componentes`
      : '      FRA: no configurada o sin permiso',
  ].join('\n'),
)

await probar('pollActivity()', () => driver.pollActivity(), (r) => `      ${r.length} eventos activos`)

console.log(`\n  ${gris('killSession() no se ejecuta: un diagnóstico no mata sesiones.')}`)
console.log(
  gris(
    `  ${'La sentencia sería: ALTER SYSTEM KILL SESSION \'<sid>,<serial>,@<inst>\' IMMEDIATE'}`,
  ),
)
console.log(gris("  Necesita ALTER SYSTEM, que es el único permiso de escritura que pide."))

await driver.close()

/* ------------------------------------------------------------------ */
/* 3 · Resumen                                                          */
/* ------------------------------------------------------------------ */

console.log(`\n${linea}`)
console.log(
  `  ${resultados.ok} consultas bien · ${resultados.permisos} sin permiso · ${resultados.errores} con error`,
)

if (grantsQueFaltan.size > 0) {
  console.log(`\n  ${ambar('Pídele esto a tu DBA:')}\n`)
  for (const g of grantsQueFaltan) console.log(`    ${g};`)
  console.log(
    gris(
      '\n    Casi todo esto lo cubre de golpe:  GRANT SELECT_CATALOG_ROLE TO sentinel_ro;',
    ),
  )
}

if (resultados.errores > 0) {
  console.log(
    `\n  ${rojo('Hubo errores que no son de permisos.')} Cópialos tal cual y los corrijo:`,
  )
  console.log(gris('    suelen ser diferencias de versión (FETCH FIRST exige 12c o superior)'))
}

if (resultados.permisos === 0 && resultados.errores === 0) {
  console.log(`\n  ${verde('Todo responde. El driver puede monitorear esta instancia.')}`)
}
console.log(`${linea}\n`)

process.exit(resultados.errores > 0 ? 1 : 0)
