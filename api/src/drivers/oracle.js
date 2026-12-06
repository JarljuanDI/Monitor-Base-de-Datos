import oracledb from 'oracledb'

/**
 * Driver de Oracle, pensado para **RAC**.
 *
 * Tres decisiones que lo gobiernan todo:
 *
 * **1. Vistas `gv$`, no `v$`.** En un cluster, `v$session` solo enseña el
 * nodo al que te conectaste. Vigilar un RAC mirando un solo nodo es peor
 * que no vigilarlo, porque la pantalla dice «todo bien» con autoridad. Cada
 * consulta lleva `inst_id` y cada sesión sabe de qué nodo viene.
 *
 * **2. Nada que exija licencia.** Aquí no se consulta `v$active_session_history`
 * ni ninguna `dba_hist_*`: eso es Diagnostics Pack, se factura aparte, y
 * Oracle audita su uso. Una herramienta de monitoreo que te genera una
 * deuda de licencias sin avisar no es una herramienta, es un problema. El
 * precio de esta decisión es que no hay percentiles ni máximos por
 * ejecución — y se dice en voz alta en vez de inventarlos.
 *
 * **3. Modo thin.** `oracledb` habla el protocolo de Oracle directamente,
 * en JavaScript puro, sin Oracle Instant Client. Eso mantiene la imagen en
 * 200 MB en vez de pasar de 1 GB, quita un paso de instalación y hace que
 * funcione sobre Alpine, donde el modo thick no tendría binarios.
 *
 * Si falta un permiso, la consulta afectada se degrada y el resto sigue
 * funcionando. `health()` dice cuáles faltan, y `npm run probar:oracle` lo
 * cuenta con el GRANT exacto que hay que pedir.
 */

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT
oracledb.fetchAsString = [oracledb.CLOB]

const GB = 1024 ** 3

/* ------------------------------------------------------------------ */
/* Consultas                                                            */
/* ------------------------------------------------------------------ */

const INSTANCIAS_SQL = `
  SELECT inst_id          AS "instId",
         instance_name    AS "name",
         host_name        AS "host",
         version          AS "version",
         status           AS "status",
         database_status  AS "dbStatus",
         TO_CHAR(startup_time, 'YYYY-MM-DD"T"HH24:MI:SS') AS "startup"
    FROM gv$instance
   ORDER BY inst_id`

/* group_id = 2 es la ventana de 60 s. La de 15 s (group_id 3) salta
   demasiado para una gráfica que se mira de reojo. */
const SYSMETRIC_SQL = `
  SELECT inst_id      AS "instId",
         metric_name  AS "name",
         value        AS "value",
         metric_unit  AS "unit"
    FROM gv$sysmetric
   WHERE group_id = 2
     AND metric_name IN ('Host CPU Utilization (%)',
                         'SQL Service Response Time',
                         'Average Active Sessions',
                         'Executions Per Sec',
                         'Current OS Load')`

/* gv$osstat da la memoria del host, que PostgreSQL no sirve. FREE_MEMORY_BYTES
   no existe en todas las plataformas: si falta, la memoria va en null. */
const OSSTAT_SQL = `
  SELECT inst_id   AS "instId",
         stat_name AS "name",
         value     AS "value"
    FROM gv$osstat
   WHERE stat_name IN ('PHYSICAL_MEMORY_BYTES', 'FREE_MEMORY_BYTES', 'NUM_CPUS')`

const BASE_SQL = `
  SELECT
    (SELECT COUNT(*) FROM gv$session
      WHERE type = 'USER' AND username IS NOT NULL)                    AS "connections",
    (SELECT SUM(current_utilization) FROM gv$resource_limit
      WHERE resource_name = 'sessions')                                AS "sessionsUsed",
    (SELECT SUM(CASE WHEN TRIM(limit_value) IN ('UNLIMITED', '-1') THEN NULL
                     ELSE TO_NUMBER(TRIM(limit_value)) END)
       FROM gv$resource_limit WHERE resource_name = 'sessions')        AS "sessionsLimit",
    (SELECT COUNT(*) FROM gv$session
      WHERE blocking_session IS NOT NULL)                              AS "blocked",
    (SELECT SUM(value) FROM gv$sysstat
      WHERE name = 'enqueue deadlocks')                                AS "deadlocks"
  FROM dual`

/**
 * El objeto bloqueado sale de `row_wait_obj#`, que es directo — en
 * PostgreSQL hubo que deducirlo de los locks concedidos porque el lock en
 * espera es sobre el `transactionid` y no lleva relación.
 *
 * Se excluye la propia sesión del monitor: aparecer en tu propia lista de
 * sesiones activas confunde, y ya pasó con PostgreSQL.
 */
const SESSIONS_SQL = `
  SELECT s.inst_id              AS "instId",
         s.sid                  AS "sid",
         s.serial#              AS "serial",
         s.username             AS "user",
         NVL(s.machine, 'local') AS "host",
         s.program              AS "program",
         s.status               AS "status",
         s.state                AS "state",
         s.event                AS "event",
         s.wait_class           AS "waitClass",
         s.blocking_instance    AS "blockingInstance",
         s.blocking_session     AS "blockingSession",
         s.last_call_et         AS "lastCallEt",
         s.sql_id               AS "sqlId",
         o.object_name          AS "lockedTable",
         q.sql_text             AS "sql"
    FROM gv$session s
    LEFT JOIN dba_objects o
           ON o.object_id = s.row_wait_obj# AND s.row_wait_obj# > 0
    LEFT JOIN gv$sqlarea q
           ON q.inst_id = s.inst_id AND q.sql_id = s.sql_id
   WHERE s.type = 'USER'
     AND s.username IS NOT NULL
     AND NOT (s.sid = SYS_CONTEXT('USERENV', 'SID')
              AND s.inst_id = TO_NUMBER(SYS_CONTEXT('USERENV', 'INSTANCE')))
   ORDER BY s.last_call_et DESC
   FETCH FIRST 200 ROWS ONLY`

/**
 * `gv$sqlarea` ya viene agregada por sql_id, pero en RAC hay una fila por
 * nodo: sin el GROUP BY, la misma consulta aparecería tres veces con un
 * tercio de sus llamadas cada vez.
 *
 * Sin Diagnostics Pack no hay percentiles ni máximo por ejecución. Van en
 * null, que es la verdad.
 */
const SLOW_SQL = `
  SELECT sql_id                        AS "id",
         MIN(sql_text)                 AS "pattern",
         SUM(executions)               AS "calls",
         SUM(elapsed_time)             AS "elapsedUs",
         SUM(rows_processed)           AS "rows",
         SUM(buffer_gets)              AS "bufferGets",
         SUM(disk_reads)               AS "diskReads",
         MIN(parsing_schema_name)      AS "schema",
         ROUND(100 * SUM(elapsed_time) /
               NULLIF((SELECT SUM(elapsed_time) FROM gv$sqlarea
                        WHERE executions > 0), 0), 1) AS "loadPct"
    FROM gv$sqlarea
   WHERE executions > 0
     AND parsing_schema_name NOT IN
         ('SYS', 'SYSTEM', 'DBSNMP', 'SYSMAN', 'XDB', 'AUDSYS', 'OUTLN')
     AND parsing_schema_name <> SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')
   GROUP BY sql_id
   ORDER BY SUM(elapsed_time) DESC
   FETCH FIRST 20 ROWS ONLY`

/* El almacenamiento es compartido en RAC: estas vistas no llevan inst_id. */
const TABLESPACES_SQL = `
  SELECT t.tablespace_name AS "name",
         ROUND(NVL(d.bytes, 0) / 1073741824, 3)                      AS "totalGB",
         ROUND((NVL(d.bytes, 0) - NVL(f.bytes, 0)) / 1073741824, 3)  AS "usedGB",
         ROUND(NVL(d.maxbytes, 0) / 1073741824, 3)                   AS "maxGB",
         d.files                                                     AS "files"
    FROM dba_tablespaces t
    LEFT JOIN (SELECT tablespace_name,
                      SUM(bytes)                           AS bytes,
                      SUM(DECODE(maxbytes, 0, bytes, maxbytes)) AS maxbytes,
                      COUNT(*)                             AS files
                 FROM dba_data_files GROUP BY tablespace_name) d
           ON d.tablespace_name = t.tablespace_name
    LEFT JOIN (SELECT tablespace_name, SUM(bytes) AS bytes
                 FROM dba_free_space GROUP BY tablespace_name) f
           ON f.tablespace_name = t.tablespace_name
   WHERE t.contents = 'PERMANENT'
   ORDER BY "usedGB" DESC NULLS LAST`

const LARGEST_SQL = `
  SELECT owner || '.' || segment_name      AS "name",
         LOWER(MIN(segment_type))          AS "type",
         ROUND(SUM(bytes) / 1073741824, 3) AS "sizeGB"
    FROM dba_segments
   WHERE owner NOT IN
         ('SYS', 'SYSTEM', 'SYSAUX', 'DBSNMP', 'OUTLN', 'XDB', 'ORDSYS',
          'MDSYS', 'CTXSYS', 'WMSYS', 'OLAPSYS', 'ORDDATA', 'LBACSYS',
          'AUDSYS', 'GSMADMIN_INTERNAL', 'APPQOSSYS', 'DVSYS', 'OJVMSYS')
   GROUP BY owner, segment_name
   ORDER BY SUM(bytes) DESC
   FETCH FIRST 10 ROWS ONLY`

const FRA_SQL = `
  SELECT space_limit        AS "limitBytes",
         space_used         AS "usedBytes",
         space_reclaimable  AS "reclaimableBytes"
    FROM v$recovery_file_dest`

const FRA_USO_SQL = `
  SELECT file_type                 AS "name",
         percent_space_used        AS "pctUsed",
         percent_space_reclaimable AS "pctReclaimable",
         number_of_files           AS "files"
    FROM v$recovery_area_usage
   WHERE percent_space_used > 0`

const FRA_RETENCION_SQL = `
  SELECT TO_NUMBER(value) AS "minutes"
    FROM v$parameter
   WHERE name = 'db_flashback_retention_target'`

const ASM_SQL = `
  SELECT name                                AS "name",
         ROUND(total_mb / 1024, 2)           AS "totalGB",
         ROUND((total_mb - free_mb) / 1024, 2) AS "usedGB",
         state                               AS "state",
         type                                AS "type"
    FROM v$asm_diskgroup
   WHERE total_mb > 0`

const ACTIVIDAD_SQL = `
  SELECT s.inst_id   AS "instId",
         s.sid       AS "sid",
         s.username  AS "user",
         q.sql_text  AS "sql",
         s.last_call_et AS "lastCallEt",
         s.blocking_session AS "blockingSession"
    FROM gv$session s
    LEFT JOIN gv$sqlarea q
           ON q.inst_id = s.inst_id AND q.sql_id = s.sql_id
   WHERE s.type = 'USER'
     AND s.username IS NOT NULL
     AND s.status = 'ACTIVE'
     AND NOT (s.sid = SYS_CONTEXT('USERENV', 'SID')
              AND s.inst_id = TO_NUMBER(SYS_CONTEXT('USERENV', 'INSTANCE')))
   FETCH FIRST 50 ROWS ONLY`

/** Lo que hace falta para cada consulta, para poder pedirlo con precisión. */
export const PERMISOS = {
  INSTANCIAS_SQL: 'GRANT SELECT ON gv_$instance TO sentinel_ro',
  SYSMETRIC_SQL: 'GRANT SELECT ON gv_$sysmetric TO sentinel_ro',
  OSSTAT_SQL: 'GRANT SELECT ON gv_$osstat TO sentinel_ro',
  BASE_SQL: 'GRANT SELECT ON gv_$session, gv_$resource_limit, gv_$sysstat TO sentinel_ro',
  SESSIONS_SQL: 'GRANT SELECT ON gv_$session, gv_$sqlarea TO sentinel_ro; GRANT SELECT_CATALOG_ROLE TO sentinel_ro',
  SLOW_SQL: 'GRANT SELECT ON gv_$sqlarea TO sentinel_ro',
  TABLESPACES_SQL: 'GRANT SELECT ON dba_tablespaces, dba_data_files, dba_free_space TO sentinel_ro',
  LARGEST_SQL: 'GRANT SELECT ON dba_segments TO sentinel_ro',
  FRA_SQL: 'GRANT SELECT ON v_$recovery_file_dest TO sentinel_ro',
  FRA_USO_SQL: 'GRANT SELECT ON v_$recovery_area_usage TO sentinel_ro',
  FRA_RETENCION_SQL: 'GRANT SELECT ON v_$parameter TO sentinel_ro',
  ASM_SQL: 'GRANT SELECT ON v_$asm_diskgroup TO sentinel_ro (solo si usas ASM)',
  ACTIVIDAD_SQL: 'GRANT SELECT ON gv_$session, gv_$sqlarea TO sentinel_ro',
}

export const CONSULTAS = {
  INSTANCIAS_SQL,
  SYSMETRIC_SQL,
  OSSTAT_SQL,
  BASE_SQL,
  SESSIONS_SQL,
  SLOW_SQL,
  TABLESPACES_SQL,
  LARGEST_SQL,
  FRA_SQL,
  FRA_USO_SQL,
  FRA_RETENCION_SQL,
  ASM_SQL,
  ACTIVIDAD_SQL,
}

/* ------------------------------------------------------------------ */
/* Mapeo puro: de filas de Oracle a lo que espera la interfaz           */
/*                                                                      */
/* Esta mitad del driver no toca la base, y por eso se puede probar sin */
/* una. `api/test/oracle.test.js` la ejercita con filas con la forma    */
/* exacta que devuelven las vistas gv$.                                 */
/* ------------------------------------------------------------------ */

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v))

/** Promedia entre nodos; sumar la CPU de tres nodos daría 300 %. */
function promedio(valores) {
  const n = valores.filter((v) => v !== null && Number.isFinite(v))
  return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null
}

/** En RAC el identificador lleva la instancia: dos nodos repiten SIDs. */
const idDe = (inst, sid, serial) => `${inst}:${sid}:${serial}`

/**
 * Filas de `gv$session` → sesiones.
 *
 * Lo delicado es la cadena de bloqueo entre nodos: `blocking_session` da el
 * SID del bloqueador y `blocking_instance` su nodo, pero no el serial, así
 * que el identificador completo hay que resolverlo cruzando con la propia
 * lista. Si el bloqueador no está en la lista —lo filtró el LIMIT, o es una
 * sesión de sistema— se deja sin resolver en vez de fabricar un id que no
 * existe.
 */
export function mapearSesiones(filas) {
  const porInstSid = new Map()
  for (const r of filas) {
    porInstSid.set(`${num(r.instId)}:${num(r.sid)}`, r)
  }

  const bloqueador = (r) => {
    if (r.blockingSession == null) return null
    /* Sin blocking_instance, el bloqueador está en el mismo nodo. */
    const inst = num(r.blockingInstance) ?? num(r.instId)
    return porInstSid.get(`${inst}:${num(r.blockingSession)}`) ?? null
  }

  const bloqueados = new Map()
  for (const r of filas) {
    const b = bloqueador(r)
    if (!b) continue
    const bid = idDe(num(b.instId), num(b.sid), num(b.serial))
    if (!bloqueados.has(bid)) bloqueados.set(bid, [])
    bloqueados.get(bid).push(idDe(num(r.instId), num(r.sid), num(r.serial)))
  }

  return filas.map((r) => {
    const inst = num(r.instId)
    const id = idDe(inst, num(r.sid), num(r.serial))
    const b = bloqueador(r)

    return {
      id,
      label: 'SID',
      pid: num(r.sid),
      instance: inst,
      user: r.user,
      host: r.host,
      db: r.program ?? null,
      /* «Esperando» manda sobre «activa»: una sesión bloqueada está
         técnicamente activa, pero lo que importa es que no avanza. */
      state: r.blockingSession != null ? 'Locked' : r.status === 'INACTIVE' ? 'Idle' : 'Active',
      duration: num(r.lastCallEt) ?? 0,
      waitFor: b ? idDe(num(b.instId), num(b.sid), num(b.serial)) : undefined,
      blocks: bloqueados.get(id),
      /* Un evento de la clase Idle no es una espera: es el motor esperando
         a que el cliente diga algo. Enseñarlo como espera asusta sin motivo. */
      waitEvent: r.waitClass && r.waitClass !== 'Idle' ? r.event : undefined,
      lockedTable: r.lockedTable ?? undefined,
      query: r.sql ?? '',
    }
  })
}

/** Filas de `gv$sysmetric`, `gv$osstat` y los contadores → el punto. */
export function mapearMetricas({ metricas = [], osstat = [], base = [] } = {}) {
  const porNombre = (n) =>
    promedio(metricas.filter((m) => m.name === n).map((m) => num(m.value)))

  /* «SQL Service Response Time» viene en centisegundos por llamada.
     A diferencia de PostgreSQL, Oracle ya da la media del intervalo: no hay
     que restar lecturas consecutivas. */
  const respuesta = porNombre('SQL Service Response Time')
  const mean = respuesta == null ? null : Math.round(respuesta * 10 * 10) / 10

  const porInstancia = new Map()
  for (const r of osstat) {
    const k = num(r.instId)
    if (!porInstancia.has(k)) porInstancia.set(k, {})
    porInstancia.get(k)[r.name] = num(r.value)
  }
  const memPorNodo = [...porInstancia.values()].map((o) => {
    const total = o.PHYSICAL_MEMORY_BYTES
    const libre = o.FREE_MEMORY_BYTES
    /* FREE_MEMORY_BYTES no existe en todas las plataformas: sin él, la
       memoria va vacía en vez de dar un número inventado. */
    return total && libre != null ? Math.round((1 - libre / total) * 100) : null
  })

  const cpu = porNombre('Host CPU Utilization (%)')
  const mem = promedio(memPorNodo)
  const b = base[0] ?? {}

  const punto = {
    t: new Date().toTimeString().slice(0, 5),
    ts: Date.now(),
    mean,
    p95: null, // sin Diagnostics Pack no hay percentiles
    max: null, // ni máximo por ejecución
    cpu: cpu == null ? null : Math.round(cpu),
    mem: mem == null ? null : Math.round(mem),
  }

  return {
    series: [punto],
    current: {
      ...punto,
      connections: num(b.connections) ?? num(b.sessionsUsed),
      maxConnections: num(b.sessionsLimit),
      blocked: num(b.blocked),
      deadlocks: num(b.deadlocks),
      activeSessions: porNombre('Average Active Sessions'),
      osLoad: porNombre('Current OS Load'),
    },
    notes: {
      mean: 'media del intervalo que calcula el propio motor (SQL Service Response Time)',
      p95: 'los percentiles exigen Diagnostics Pack: no se consultan a propósito',
      cpu: 'media entre los nodos del cluster, no la suma',
    },
  }
}

/** Filas de `gv$sqlarea` → consultas lentas. */
export function mapearConsultasLentas(filas) {
  return filas.map((r) => {
    const calls = num(r.calls) ?? 0
    const elapsedUs = num(r.elapsedUs) ?? 0
    return {
      id: r.id,
      pattern: (r.pattern ?? '').replace(/\s+/g, ' ').trim(),
      calls,
      /* Sin llamadas no hay media. Dividir por cero daría Infinity y la
         gráfica se iría al infinito sin decir por qué. */
      avgMs: calls > 0 ? Math.round((elapsedUs / calls / 1000) * 10) / 10 : null,
      p95Ms: null,
      maxMs: null,
      stddevMs: null,
      cpuLoad: num(r.loadPct) ?? 0,
      rowsScanned: num(r.rows) ?? 0,
      table: r.schema ?? null,
      plan: null, // el plan se pide aparte con DBMS_XPLAN
    }
  })
}

/** Filas de las vistas de espacio → la vista de Almacenamiento. */
export function mapearAlmacenamiento({
  tablespaces = [],
  largest = [],
  fra = [],
  fraUso = [],
  retencion = [],
  asm = [],
} = {}) {
  const f = fra[0]
  const totalFraGB = f ? num(f.limitBytes) / GB : null

  return {
    engine: 'oracle',
    volumes: asm.map((d) => ({
      name: d.name,
      usedGB: num(d.usedGB),
      totalGB: num(d.totalGB),
      mount: `ASM ${d.type ?? ''}`.trim(),
    })),
    tablespaces: tablespaces.map((t) => ({
      name: t.name,
      usedGB: num(t.usedGB),
      /* El total es hasta dónde pueden crecer los ficheros con AUTOEXTEND,
         no su tamaño de hoy: un tablespace «lleno» que todavía puede
         extenderse no es una urgencia, y tratarlo como tal gasta la
         credibilidad de las alertas. */
      totalGB: num(t.maxGB) || num(t.totalGB),
      objects: num(t.files),
    })),
    fra:
      f && totalFraGB
        ? {
            totalGB: Math.round(totalFraGB * 100) / 100,
            usedGB: Math.round((num(f.usedBytes) / GB) * 100) / 100,
            reclaimableGB: Math.round((num(f.reclaimableBytes) / GB) * 100) / 100,
            retentionDays:
              retencion[0]?.minutes != null
                ? Math.round((num(retencion[0].minutes) / 1440) * 10) / 10
                : null,
            components: fraUso.map((c) => ({
              name: c.name,
              gb: Math.round((num(c.pctUsed) / 100) * totalFraGB * 100) / 100,
            })),
          }
        : null,
    history: [],
    largest: largest.map((o) => ({
      name: o.name,
      type: o.type,
      sizeGB: num(o.sizeGB),
      bloatPct: null,
    })),
    notes: {
      totalGB: 'el total es el máximo con AUTOEXTEND, no el tamaño actual del fichero',
      bloatPct:
        'calcularlo de verdad exige DBMS_SPACE o estadísticas frescas; se deja en null ' +
        'en vez de dar un número que suele estar mal',
      history: 'el histórico de crecimiento vive en AWR, que requiere Diagnostics Pack',
    },
  }
}

/** Filas de sesiones activas → eventos del stream en vivo. */
export function mapearActividad(filas) {
  return filas.map((r) => ({
    at: new Date().toISOString(),
    kind: r.blockingSession != null ? 'lock' : 'query',
    user: r.user,
    db: `nodo ${num(r.instId)}`,
    sql: r.sql ?? '',
    ms: (num(r.lastCallEt) ?? 0) * 1000,
  }))
}

/**
 * Descompone `instancia:sid:serial`, o null si no tiene esa forma.
 *
 * Es la única defensa real contra una inyección: `ALTER SYSTEM` no admite
 * parámetros enlazados, así que la sentencia se compone con texto y estos
 * tres trozos tienen que ser enteros sí o sí.
 */
export function partesDeId(id) {
  const partes = String(id ?? '').split(':')
  if (partes.length !== 3) return null
  if (!partes.every((p) => /^\d+$/.test(p))) return null
  const [inst, sid, serial] = partes
  return { inst, sid, serial }
}

/**
 * El `@inst` no es decorativo: sin él Oracle busca ese SID en el nodo al
 * que estás conectado y puede matar otra sesión distinta con el mismo
 * número en otro nodo.
 */
export function sentenciaKill({ inst, sid, serial }) {
  return `ALTER SYSTEM KILL SESSION '${sid},${serial},@${inst}' IMMEDIATE`
}

/* ------------------------------------------------------------------ */

/** `oracle://usuario:clave@host:1521/servicio` → lo que espera oracledb. */
export function parseOracleUrl(url) {
  const u = new URL(url)
  if (!/^oracle:?$/.test(u.protocol.replace(':', '') + ':')) {
    throw new Error(`esquema no soportado: ${u.protocol}`)
  }
  const servicio = decodeURIComponent(u.pathname.replace(/^\//, ''))
  if (!u.hostname || !servicio) {
    throw new Error(
      'la URL de Oracle necesita host y servicio: oracle://usuario:clave@host:1521/servicio',
    )
  }
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    connectString: `${u.hostname}:${u.port || 1521}/${servicio}`,
  }
}

/** Errores que significan «no tienes permiso», no «está roto». */
function esFaltaDePermiso(err) {
  const m = String(err?.message ?? '')
  // ORA-00942 tabla o vista no existe · ORA-01031 privilegios insuficientes
  return /ORA-00942|ORA-01031/.test(m)
}

export function createOracleDriver(url) {
  const cfg = parseOracleUrl(url)
  let poolPromise = null

  /** Consultas que fallaron por permisos, para contarlo en `health()`. */
  const sinPermiso = new Map()

  async function pool() {
    poolPromise ??= oracledb.createPool({
      ...cfg,
      poolMin: 0,
      poolMax: 4,
      poolTimeout: 60,
      /* Una consulta de monitoreo que tarda más de diez segundos ya no
         informa de nada: deja de ser un diagnóstico y pasa a ser carga. */
      queueTimeout: 10_000,
    })
    return poolPromise
  }

  async function q(sql, binds = {}) {
    const p = await pool()
    const conn = await p.getConnection()
    try {
      conn.callTimeout = 10_000
      const res = await conn.execute(sql, binds)
      return res.rows ?? []
    } finally {
      await conn.close()
    }
  }

  /**
   * Ejecuta una consulta sabiendo que puede no estar concedida.
   *
   * Que falte un GRANT no puede tumbar la pantalla entera: se apunta cuál
   * falta, se devuelve el valor de reserva, y `health()` lo cuenta.
   */
  async function opcional(nombre, sql, reserva = []) {
    try {
      const filas = await q(sql)
      sinPermiso.delete(nombre)
      return filas
    } catch (err) {
      if (esFaltaDePermiso(err)) {
        sinPermiso.set(nombre, PERMISOS[nombre] ?? nombre)
        return reserva
      }
      throw err
    }
  }

  return {
    name: 'oracle',

    async health() {
      const instancias = await opcional('INSTANCIAS_SQL', INSTANCIAS_SQL)
      const [{ now } = {}] = await q(
        `SELECT TO_CHAR(SYSTIMESTAMP, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM') AS "now" FROM dual`,
      )

      const caidas = instancias.filter((i) => i.status !== 'OPEN')
      const faltan = [...sinPermiso.keys()]

      return {
        ok: instancias.length > 0 && caidas.length === 0,
        driver: 'oracle',
        serverTime: now,
        /* En RAC, «la base responde» no basta: puede responder un nodo y
           estar caído otro, y las sesiones de ese nodo no se ven. */
        instances: instancias.map((i) => ({
          id: num(i.instId),
          name: i.name,
          host: i.host,
          version: i.version,
          status: i.status,
          startedAt: i.startup,
        })),
        rac: instancias.length > 1,
        statStatements: !sinPermiso.has('SLOW_SQL'),
        missingGrants: faltan.map((k) => PERMISOS[k] ?? k),
        note:
          caidas.length > 0
            ? `nodos no abiertos: ${caidas.map((i) => i.name).join(', ')}`
            : faltan.length > 0
              ? `faltan permisos para ${faltan.length} consulta(s); mira missingGrants`
              : undefined,
      }
    },

    async metrics() {
      const [metricas, osstat, base] = await Promise.all([
        opcional('SYSMETRIC_SQL', SYSMETRIC_SQL),
        opcional('OSSTAT_SQL', OSSTAT_SQL),
        opcional('BASE_SQL', BASE_SQL, [{}]),
      ])
      return mapearMetricas({ metricas, osstat, base })
    },

    async sessions() {
      return mapearSesiones(await opcional('SESSIONS_SQL', SESSIONS_SQL))
    },

    async slowQueries() {
      return mapearConsultasLentas(await opcional('SLOW_SQL', SLOW_SQL))
    },

    async storage() {
      const [tablespaces, largest, fra, fraUso, retencion, asm] = await Promise.all([
        opcional('TABLESPACES_SQL', TABLESPACES_SQL),
        opcional('LARGEST_SQL', LARGEST_SQL),
        opcional('FRA_SQL', FRA_SQL),
        opcional('FRA_USO_SQL', FRA_USO_SQL),
        opcional('FRA_RETENCION_SQL', FRA_RETENCION_SQL),
        opcional('ASM_SQL', ASM_SQL),
      ])
      return mapearAlmacenamiento({ tablespaces, largest, fra, fraUso, retencion, asm })
    },

    /**
     * Mata una sesión **en su propio nodo**.
     *
     * El `@inst_id` no es opcional en RAC: sin él, Oracle busca el SID en el
     * nodo al que estás conectado y o no lo encuentra, o —peor— encuentra
     * otro distinto con el mismo número y mata al que no era.
     */
    async killSession(id) {
      const partes = partesDeId(id)
      if (!partes) {
        return { ok: false, reason: `identificador inválido: ${id}. Se espera instancia:sid:serial` }
      }

      try {
        await q(sentenciaKill(partes))
        return {
          ok: true,
          id,
          pid: Number(partes.sid),
          instance: Number(partes.inst),
          simulated: false,
        }
      } catch (err) {
        const m = String(err.message)
        if (/ORA-00030/.test(m)) return { ok: false, id, reason: 'esa sesión ya no existe' }
        if (/ORA-01031/.test(m)) {
          return { ok: false, id, reason: 'falta ALTER SYSTEM para cerrar sesiones' }
        }
        return { ok: false, id, reason: m }
      }
    },

    async pollActivity() {
      return mapearActividad(await opcional('ACTIVIDAD_SQL', ACTIVIDAD_SQL))
    },

    async close() {
      if (poolPromise) {
        const p = await poolPromise
        await p.close(5)
        poolPromise = null
      }
    },
  }
}
