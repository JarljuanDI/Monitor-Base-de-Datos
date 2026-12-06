/**
 * Qué mira cada agente.
 *
 * Cada comprobación recibe el driver y los umbrales, y devuelve hallazgos.
 * El `id` de un hallazgo identifica EL PROBLEMA, no la ocurrencia: el mismo
 * bloqueo detectado diez veces seguidas tiene el mismo id, y de eso dependen
 * la agrupación y el silencio posterior.
 *
 * Un agente que no encuentra nada devuelve lista vacía. No se inventan
 * hallazgos para que la pantalla no quede sosa.
 */

import { ultimaMuestra } from '../muestreo.js'

const nf = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })
/* ISO siempre: formatear la hora aquí la dejaría en la zona del contenedor
   (UTC), que no es la de quien mira la pantalla. Eso lo hace el navegador. */
const hhmm = () => new Date().toISOString()

/* ---------------------------------------------------------------- */

async function checkLocks(driver) {
  const sessions = await driver.sessions()
  const blocked = sessions.filter((s) => s.state === 'Locked')
  if (blocked.length === 0) return []

  /* Se reporta por BLOQUEADOR, no por bloqueado: una transacción huérfana
     que frena a seis sesiones es un problema, no seis. */
  const porBloqueador = new Map()
  for (const s of blocked) {
    const key = s.waitFor ?? 'desconocido'
    if (!porBloqueador.has(key)) porBloqueador.set(key, [])
    porBloqueador.get(key).push(s)
  }

  return [...porBloqueador.entries()].map(([blockerId, victimas]) => {
    const peor = Math.max(...victimas.map((v) => v.duration ?? 0))
    const blocker = sessions.find((s) => s.id === blockerId)
    /* El motor decide cómo se llama: «PID» en PostgreSQL, «SID» en Oracle.
       Escribirlo a mano aquí haría que las alertas de Oracle hablaran de
       PIDs que nadie puede buscar. */
    const comoSeLlama = blocker?.label ?? victimas[0]?.label ?? 'PID'
    const nodo = blocker?.instance != null ? ` (nodo ${blocker.instance})` : ''
    return {
      id: `lock-${blockerId}`,
      level: 'critical',
      at: hhmm(),
      title: `${comoSeLlama} ${blocker?.pid ?? blockerId}${nodo} bloquea a ${victimas.length} sesión${victimas.length === 1 ? '' : 'es'}`,
      detail:
        `${victimas.map((v) => `${v.label ?? 'PID'} ${v.pid}`).join(', ')} ` +
        `${victimas.length === 1 ? 'lleva' : 'llevan'} hasta ${peor} s esperando` +
        (blocker ? ` a ${blocker.user} (${blocker.state})` : '') +
        `. Tabla: ${victimas[0].lockedTable ?? 'desconocida'}.`,
    }
  })
}

/* ---------------------------------------------------------------- */

async function checkPerformance(driver, th) {
  /* Lee la muestra que acaba de tomar el muestreador en vez de pedir otra.
     Dos consumidores llamando a `driver.metrics()` se reparten los deltas
     de pg_stat_statements y los dos acaban con la mitad de la verdad. */
  const current = ultimaMuestra()
  if (!current) return [] // todavía no hay primera muestra
  const out = []

  if (current.mean != null && current.mean > th.latency) {
    out.push({
      id: 'perf-latency',
      level: current.mean > th.latency * 2 ? 'critical' : 'warning',
      at: hhmm(),
      title: `Latencia media en ${nf.format(current.mean)} ms`,
      detail: `Por encima del umbral de ${th.latency} ms. Máximo histórico: ${nf.format(current.max ?? 0)} ms.`,
    })
  }

  if (current.connections != null && current.maxConnections) {
    const pct = Math.round((current.connections / current.maxConnections) * 100)
    if (pct > 70) {
      out.push({
        id: 'perf-pool',
        level: pct > 90 ? 'critical' : 'warning',
        at: hhmm(),
        title: `Pool de conexiones al ${pct} %`,
        detail: `${current.connections} de ${current.maxConnections}. Si crece por sesiones en espera, ampliarlo solo agranda la cola.`,
      })
    }
  }

  if (current.deadlocks > 0) {
    out.push({
      id: 'perf-deadlocks',
      level: 'warning',
      at: hhmm(),
      title: `${current.deadlocks} deadlocks acumulados`,
      detail: 'Contador desde el último reinicio de estadísticas, no del intervalo.',
    })
  }

  return out
}

/* ---------------------------------------------------------------- */

async function checkQueries(driver, th) {
  const queries = await driver.slowQueries()
  if (queries.length === 0) return []

  return queries
    .filter((q) => q.avgMs > th.latency)
    .slice(0, 3)
    .map((q) => ({
      id: `query-${q.id}`,
      level: q.avgMs > th.latency * 4 ? 'critical' : 'warning',
      at: hhmm(),
      title: `Consulta lenta sobre ${q.table ?? 'la base'}: ${nf.format(q.avgMs)} ms de media`,
      detail:
        `${nf.format(q.calls)} llamadas, ${q.cpuLoad}% del tiempo total del motor. ` +
        `Patrón: ${String(q.pattern).replace(/\s+/g, ' ').slice(0, 110)}`,
    }))
}

/* ---------------------------------------------------------------- */

async function checkStorage(driver, th) {
  const data = await driver.storage()
  const out = []

  for (const ts of data.tablespaces ?? []) {
    if (!ts.totalGB) continue // sin total conocido no hay porcentaje que juzgar
    const pct = Math.round((ts.usedGB / ts.totalGB) * 100)
    if (pct >= th.storage) {
      out.push({
        id: `storage-ts-${ts.name}`,
        level: pct >= th.storage + 10 ? 'critical' : 'warning',
        at: hhmm(),
        title: `Tablespace ${ts.name} al ${pct} %`,
        detail: `${nf.format(ts.usedGB)} de ${nf.format(ts.totalGB)} GB. Umbral configurado: ${th.storage} %.`,
      })
    }
  }

  if (data.fra?.totalGB) {
    const pct = Math.round((data.fra.usedGB / data.fra.totalGB) * 100)
    if (pct >= th.fra) {
      out.push({
        id: 'storage-fra',
        level: pct >= th.fra + 10 ? 'critical' : 'warning',
        at: hhmm(),
        title: `Fast Recovery Area al ${pct} %`,
        detail: 'Cuando la FRA se llena, la base deja de archivar redo y se detiene.',
      })
    }
  }

  for (const o of (data.largest ?? []).filter((x) => x.bloatPct >= 30).slice(0, 2)) {
    out.push({
      id: `storage-bloat-${o.name}`,
      level: 'warning',
      at: hhmm(),
      title: `Bloat del ${o.bloatPct} % en ${o.name}`,
      detail: `Recuperables unos ${nf.format((o.sizeGB * o.bloatPct) / 100)} GB con REINDEX o VACUUM FULL.`,
    })
  }

  return out
}

/* ---------------------------------------------------------------- */

async function checkAvailability(driver) {
  try {
    const health = await driver.health()
    if (health.ok) return []
    return [
      {
        id: 'availability',
        level: 'critical',
        at: hhmm(),
        title: 'La instancia no responde como se espera',
        detail: health.note ?? 'El chequeo de salud devolvió un estado no correcto.',
      },
    ]
  } catch (err) {
    return [
      {
        id: 'availability',
        level: 'critical',
        at: hhmm(),
        title: 'La instancia no responde',
        detail: err.message,
      },
    ]
  }
}

/* ---------------------------------------------------------------- */

/** Un agente por dominio. `source` enlaza con las reglas de notificación. */
export const AGENTS = [
  {
    id: 'locks',
    source: 'locks',
    name: 'Vigía de bloqueos',
    scope: 'pg_locks · pg_blocking_pids()',
    icon: 'lock',
    everyMs: 10_000,
    every: '10 s',
    run: checkLocks,
  },
  {
    id: 'performance',
    source: 'performance',
    name: 'Vigía de rendimiento',
    scope: 'Latencia, conexiones, deadlocks',
    icon: 'activity',
    everyMs: 15_000,
    every: '15 s',
    run: checkPerformance,
  },
  {
    id: 'queries',
    source: 'queries',
    name: 'Vigía de consultas',
    scope: 'pg_stat_statements',
    icon: 'search',
    everyMs: 60_000,
    every: '1 min',
    run: checkQueries,
  },
  {
    id: 'storage',
    source: 'storage',
    name: 'Vigía de almacenamiento',
    scope: 'Tablespaces, FRA, bloat',
    icon: 'database',
    everyMs: 300_000,
    every: '5 min',
    run: checkStorage,
  },
  {
    id: 'availability',
    source: 'availability',
    name: 'Sonda de conexión',
    scope: 'Disponibilidad de la instancia',
    icon: 'activity',
    everyMs: 20_000,
    every: '20 s',
    run: checkAvailability,
  },
]
