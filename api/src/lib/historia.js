import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * El histórico: métricas, incidentes y entregas que sobreviven al reinicio.
 *
 * SQLite y no PostgreSQL por dos razones. La primera, que el backend se
 * conecta a la base monitoreada con un usuario de **solo lectura**: escribir
 * ahí nuestro propio histórico no solo sería imposible, sería ensuciar
 * justo aquello que estamos midiendo. La segunda, que un archivo en el
 * volumen de datos no añade ningún servicio que levantar, vigilar y
 * respaldar aparte.
 *
 * `node:sqlite` viene dentro de Node, así que esto no trae ninguna
 * dependencia nueva ni compilación nativa en la imagen.
 *
 * Lo que hace a este módulo algo más que un `INSERT`: los hallazgos no se
 * guardan como líneas de registro sino como **incidentes**, con su apertura,
 * su última vez y su cierre. «La tabla orders se bloqueó 14 veces este mes,
 * la peor durante 23 minutos» es una pregunta que un log de eventos no
 * responde sin hacer malabares.
 */

const FILE = resolve(process.env.HISTORY_FILE ?? './data/historia.db')

/** Cuánto se guarda. Pasado eso, la purga diaria lo borra. */
const DIAS_MUESTRAS = Number.parseInt(process.env.HISTORY_DAYS ?? '30', 10)
const DIAS_INCIDENTES = Number.parseInt(process.env.HISTORY_INCIDENT_DAYS ?? '180', 10)

const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS muestras (
    t               INTEGER PRIMARY KEY,
    media           REAL,
    p95             REAL,
    pico            REAL,
    cpu             REAL,
    mem             REAL,
    conexiones      INTEGER,
    conexiones_max  INTEGER,
    bloqueadas      INTEGER,
    deadlocks       INTEGER
  );

  CREATE TABLE IF NOT EXISTS incidentes (
    id       INTEGER PRIMARY KEY,
    clave    TEXT    NOT NULL,
    agente   TEXT    NOT NULL,
    nivel    TEXT    NOT NULL,
    titulo   TEXT    NOT NULL,
    detalle  TEXT,
    abierto  INTEGER NOT NULL,
    visto    INTEGER NOT NULL,
    cerrado  INTEGER,
    veces    INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_inc_abierto ON incidentes(abierto);
  CREATE INDEX IF NOT EXISTS idx_inc_agente  ON incidentes(agente);
  -- Como mucho un incidente vivo por problema. Que lo garantice la base y
  -- no la disciplina de quien escriba el siguiente INSERT.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_inc_vivo
    ON incidentes(clave) WHERE cerrado IS NULL;

  CREATE TABLE IF NOT EXISTS entregas (
    id        TEXT PRIMARY KEY,
    t         INTEGER NOT NULL,
    canal     TEXT    NOT NULL,
    severidad TEXT,
    titulo    TEXT,
    destino   TEXT,
    estado    TEXT    NOT NULL,
    ms        INTEGER,
    nota      TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ent_t ON entregas(t);
`

let db = null
let logger = console

export function setLogger(l) {
  logger = l
}

export function abrir() {
  if (db) return db
  mkdirSync(dirname(FILE), { recursive: true })
  db = new DatabaseSync(FILE)

  /* WAL: las lecturas no bloquean a quien escribe. Importa porque el
     muestreador escribe cada pocos segundos mientras alguien mira una
     gráfica de 24 horas. */
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 5000')
  /* NORMAL en vez de FULL: en el peor corte se pierden los últimos
     segundos de muestreo, no la base. Para un histórico de métricas ese
     canje sale a cuenta. */
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec(ESQUEMA)
  return db
}

export function cerrar() {
  if (!db) return
  /* Volcar el WAL al archivo principal antes de cerrar. Sin esto, copiar
     `historia.db` sin sus `-wal` y `-shm` se lleva una base incompleta, y
     «respaldar el volumen» es justo lo que alguien va a hacer. */
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } catch {
    /* si no se puede, cerrar igual: perder el volcado no justifica
       bloquear el apagado */
  }
  db.close()
  db = null
}

/* ------------------------------------------------------------------ */
/* Métricas                                                             */
/* ------------------------------------------------------------------ */

const hhmm = (ts) =>
  new Date(ts).toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

/** Fila de la base → el punto que espera la gráfica. */
function aPunto(r) {
  return {
    t: hhmm(r.t),
    ts: r.t,
    mean: r.media,
    p95: r.p95,
    max: r.pico,
    cpu: r.cpu,
    mem: r.mem,
    connections: r.conexiones,
    maxConnections: r.conexiones_max,
    blocked: r.bloqueadas,
    deadlocks: r.deadlocks,
  }
}

export function guardarMuestra(p) {
  abrir()
    .prepare(
      `INSERT OR REPLACE INTO muestras
         (t, media, p95, pico, cpu, mem, conexiones, conexiones_max, bloqueadas, deadlocks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      p.ts ?? Date.now(),
      p.mean ?? null,
      p.p95 ?? null,
      p.max ?? null,
      p.cpu ?? null,
      p.mem ?? null,
      p.connections ?? null,
      p.maxConnections ?? null,
      p.blocked ?? null,
      p.deadlocks ?? null,
    )
}

/**
 * Serie de un rango, agrupada para que no lleguen 5.760 puntos a un gráfico
 * de 700 píxeles.
 *
 * Se promedia dentro de cada cubo, salvo el pico, que se queda con el
 * máximo: promediar un pico lo borra, y el pico es justo lo que se mira.
 * Un cubo entero sin tráfico sigue dando `null` y no cero — `AVG` ignora
 * los nulos, pero si todos lo son devuelve null, que es lo correcto.
 */
export function serie({ desde, hasta = Date.now(), maxPuntos = 240 }) {
  const cubo = Math.max(1000, Math.ceil((hasta - desde) / maxPuntos))
  const filas = abrir()
    .prepare(
      `SELECT (t / ?) * ?            AS t,
              AVG(media)             AS media,
              AVG(p95)               AS p95,
              MAX(pico)              AS pico,
              AVG(cpu)               AS cpu,
              AVG(mem)               AS mem,
              CAST(AVG(conexiones) AS INTEGER)     AS conexiones,
              MAX(conexiones_max)    AS conexiones_max,
              MAX(bloqueadas)        AS bloqueadas,
              MAX(deadlocks)         AS deadlocks
         FROM muestras
        WHERE t >= ? AND t <= ?
        GROUP BY t / ?
        ORDER BY t`,
    )
    .all(cubo, cubo, desde, hasta, cubo)

  return { puntos: filas.map(aPunto), cuboMs: cubo }
}

export function ultimaMuestraGuardada() {
  const r = abrir().prepare('SELECT * FROM muestras ORDER BY t DESC LIMIT 1').get()
  return r ? aPunto(r) : null
}

/* ------------------------------------------------------------------ */
/* Incidentes                                                           */
/* ------------------------------------------------------------------ */

/**
 * Reconcilia lo que un agente acaba de encontrar con lo que ya estaba
 * abierto.
 *
 * - Un hallazgo nuevo abre un incidente.
 * - Uno que sigue ahí actualiza su «última vez» y su contador, no duplica.
 * - Uno que ya no aparece se cierra.
 *
 * **Solo se llama cuando la pasada del agente fue bien.** Si el agente
 * falló, no sabemos si el problema sigue o no, y cerrar sus incidentes
 * sería afirmar que se arreglaron. «No pude mirar» no es «ya no pasa».
 *
 * @returns {{abiertos: number, cerrados: number}}
 */
export function registrarHallazgos(agente, hallazgos) {
  const base = abrir()
  const ahora = Date.now()
  let abiertos = 0
  let cerrados = 0

  const vivo = base.prepare(
    'SELECT id, veces FROM incidentes WHERE clave = ? AND cerrado IS NULL',
  )
  const actualizar = base.prepare(
    `UPDATE incidentes
        SET visto = ?, veces = veces + 1, nivel = ?, titulo = ?, detalle = ?
      WHERE id = ?`,
  )
  const insertar = base.prepare(
    `INSERT INTO incidentes (clave, agente, nivel, titulo, detalle, abierto, visto)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )

  for (const h of hallazgos) {
    const actual = vivo.get(h.clave ?? h.id)
    if (actual) {
      actualizar.run(ahora, h.level, h.title, h.detail ?? null, actual.id)
    } else {
      insertar.run(h.clave ?? h.id, agente, h.level, h.title, h.detail ?? null, ahora, ahora)
      abiertos++
    }
  }

  /* Cerrar los de ESTE agente que ya no aparecen. Acotarlo por agente no es
     cosmético: sin eso, la pasada de un vigía cerraría los incidentes de
     los otros cuatro. */
  const claves = hallazgos.map((h) => h.clave ?? h.id)
  const huecos = claves.map(() => '?').join(',')
  const res = base
    .prepare(
      `UPDATE incidentes SET cerrado = ?
        WHERE agente = ? AND cerrado IS NULL` +
        (claves.length ? ` AND clave NOT IN (${huecos})` : ''),
    )
    .run(ahora, agente, ...claves)
  cerrados = res.changes

  return { abiertos, cerrados }
}

export function incidentes({ desde, hasta = Date.now(), soloAbiertos = false, limite = 200 }) {
  const filas = abrir()
    .prepare(
      `SELECT * FROM incidentes
        WHERE visto >= ? AND abierto <= ?
          ${soloAbiertos ? 'AND cerrado IS NULL' : ''}
        ORDER BY (cerrado IS NULL) DESC, abierto DESC
        LIMIT ?`,
    )
    .all(desde, hasta, limite)

  return filas.map((r) => ({
    id: r.id,
    clave: r.clave,
    agente: r.agente,
    nivel: r.nivel,
    titulo: r.titulo,
    detalle: r.detalle,
    abierto: new Date(r.abierto).toISOString(),
    visto: new Date(r.visto).toISOString(),
    cerrado: r.cerrado ? new Date(r.cerrado).toISOString() : null,
    /* Un incidente vivo dura hasta ahora; uno cerrado, hasta que se cerró. */
    duracionMs: (r.cerrado ?? Date.now()) - r.abierto,
    veces: r.veces,
  }))
}

/** Para la cabecera: cuántos y cuánto, en el rango pedido. */
export function resumenIncidentes({ desde, hasta = Date.now() }) {
  const r = abrir()
    .prepare(
      `SELECT COUNT(*)                                        AS total,
              SUM(cerrado IS NULL)                            AS abiertos,
              SUM(nivel = 'critical')                         AS criticos,
              MAX(COALESCE(cerrado, ?) - abierto)             AS peorMs
         FROM incidentes
        WHERE visto >= ? AND abierto <= ?`,
    )
    .get(hasta, desde, hasta)
  return {
    total: r?.total ?? 0,
    abiertos: r?.abiertos ?? 0,
    criticos: r?.criticos ?? 0,
    peorMs: r?.peorMs ?? 0,
  }
}

/* ------------------------------------------------------------------ */
/* Entregas                                                             */
/* ------------------------------------------------------------------ */

export function guardarEntrega(e) {
  abrir()
    .prepare(
      `INSERT OR REPLACE INTO entregas
         (id, t, canal, severidad, titulo, destino, estado, ms, nota)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      e.id,
      e.ts ?? Date.now(),
      e.channel,
      e.severity ?? null,
      e.title ?? null,
      e.target ?? null,
      e.status,
      e.ms ?? 0,
      e.note ?? null,
    )
}

export function entregas(limite = 50) {
  return abrir()
    .prepare('SELECT * FROM entregas ORDER BY t DESC LIMIT ?')
    .all(limite)
    .map((r) => ({
      id: r.id,
      at: new Date(r.t).toISOString(),
      channel: r.canal,
      severity: r.severidad,
      title: r.titulo,
      target: r.destino,
      status: r.estado,
      ms: r.ms,
      note: r.nota ?? undefined,
    }))
}

/* ------------------------------------------------------------------ */

/**
 * Purga lo viejo. Sin esto, una instalación que lleve dos años acumula
 * millones de muestras que nadie va a mirar.
 */
export function purgar() {
  const base = abrir()
  const ahora = Date.now()
  const m = base
    .prepare('DELETE FROM muestras WHERE t < ?')
    .run(ahora - DIAS_MUESTRAS * 86_400_000).changes
  const i = base
    .prepare('DELETE FROM incidentes WHERE cerrado IS NOT NULL AND cerrado < ?')
    .run(ahora - DIAS_INCIDENTES * 86_400_000).changes
  const e = base
    .prepare('DELETE FROM entregas WHERE t < ?')
    .run(ahora - DIAS_INCIDENTES * 86_400_000).changes

  if (m + i + e > 0) {
    logger.info?.(`purga del histórico: ${m} muestras, ${i} incidentes, ${e} entregas`)
  }
  return { muestras: m, incidentes: i, entregas: e }
}

export function tamano() {
  const base = abrir()
  const n = (t) => base.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c
  return { muestras: n('muestras'), incidentes: n('incidentes'), entregas: n('entregas') }
}
