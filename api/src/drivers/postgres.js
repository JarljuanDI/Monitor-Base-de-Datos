import pg from 'pg'

/**
 * Driver de PostgreSQL. Todo lo que lee está en el modal de «Permisos
 * necesarios» del frontend: requiere el rol `pg_monitor` y, para el histórico
 * de consultas, la extensión `pg_stat_statements`.
 *
 * Dos honestidades sobre lo que Postgres SÍ y NO puede decir:
 *
 * - `pg_stat_statements` no guarda percentiles. Expone media, máximo y
 *   desviación. Aquí se devuelve `maxMs` real y `p95Ms: null`; inventar un
 *   p95 a partir de la media sería un número falso con pinta de dato.
 * - El tamaño TOTAL de un tablespace es del sistema de archivos, no del
 *   motor. Se devuelve lo usado y `totalGB: null`; el total hay que
 *   configurarlo o leerlo del host.
 */

const { Pool } = pg

const SESSIONS_SQL = `
  SELECT a.pid,
         a.usename                                          AS "user",
         host(a.client_addr)                                AS host,
         a.datname                                          AS db,
         a.state,
         GREATEST(0, EXTRACT(EPOCH FROM (now() - a.query_start))::int) AS duration,
         a.wait_event_type,
         a.query,
         pg_blocking_pids(a.pid)                            AS blocking_pids,
         lk.relname                                         AS locked_table
  FROM pg_stat_activity a
  -- Sobre qué tabla está esperando. Ojo con el detalle: en una espera de
  -- fila el lock NO concedido es sobre el transactionid, que no lleva
  -- relación. La tabla aparece en el lock de tipo 'tuple' — que además es
  -- justo la fila en disputa — y, si no, en los locks de relación ya
  -- concedidos. Se excluyen los índices (relkind = 'r').
  LEFT JOIN LATERAL (
      SELECT c.relname
      FROM pg_locks l
      JOIN pg_class c   ON c.oid = l.relation
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE l.pid = a.pid
        AND l.relation IS NOT NULL
        AND c.relkind = 'r'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY (l.locktype = 'tuple') DESC, l.granted ASC
      LIMIT 1
  ) lk ON true
  WHERE a.backend_type = 'client backend'
    AND a.pid <> pg_backend_pid()
  ORDER BY duration DESC NULLS LAST
  LIMIT 200;
`

const SLOW_SQL = `
  SELECT s.queryid::text                      AS id,
         s.query                              AS pattern,
         s.calls,
         round(s.mean_exec_time::numeric, 1)  AS avg_ms,
         round(s.max_exec_time::numeric, 1)   AS max_ms,
         round(s.stddev_exec_time::numeric, 1) AS stddev_ms,
         s.rows,
         round((100 * s.total_exec_time / NULLIF(SUM(s.total_exec_time) OVER (), 0))::numeric, 1) AS load_pct
  FROM pg_stat_statements s
  WHERE s.calls > 1
    -- Fuera las consultas del propio monitor: corren como el usuario de
    -- monitoreo. Sin esto, la herramienta se lista a sí misma como la
    -- principal ofensora, que es a la vez ridículo e inútil.
    AND s.userid <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
  ORDER BY s.total_exec_time DESC
  LIMIT 25;
`

const METRICS_SQL = `
  SELECT (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') AS connections,
         (SELECT setting::int FROM pg_settings WHERE name = 'max_connections')          AS max_connections,
         (SELECT count(*) FROM pg_stat_activity
           WHERE backend_type = 'client backend' AND cardinality(pg_blocking_pids(pid)) > 0) AS blocked,
         (SELECT coalesce(sum(xact_commit), 0) FROM pg_stat_database)                   AS commits,
         (SELECT coalesce(sum(xact_rollback), 0) FROM pg_stat_database)                 AS rollbacks,
         (SELECT coalesce(sum(deadlocks), 0) FROM pg_stat_database)                     AS deadlocks;
`

/*
 * Acumulados crudos, NO la media ya calculada.
 *
 * `pg_stat_statements` cuenta desde el último reset, así que su media apenas
 * se mueve: graficarla da una línea plana que no dice nada de «la última
 * hora». Lo que sirve es la diferencia entre dos lecturas — tiempo gastado
 * dividido por llamadas hechas EN ESE INTERVALO.
 */
const LATENCY_SQL = `
  SELECT COALESCE(SUM(total_exec_time), 0) AS total_ms,
         COALESCE(SUM(calls), 0)           AS calls,
         COALESCE(MAX(max_exec_time), 0)   AS max_ms
  FROM pg_stat_statements
  WHERE userid <> (SELECT oid FROM pg_roles WHERE rolname = current_user);
`

const TABLESPACES_SQL = `
  SELECT spcname                                    AS name,
         pg_tablespace_size(oid) / 1073741824.0     AS used_gb
  FROM pg_tablespace
  WHERE pg_tablespace_location(oid) <> '' OR spcname = 'pg_default';
`

const LARGEST_SQL = `
  SELECT n.nspname || '.' || c.relname                 AS name,
         CASE c.relkind WHEN 'r' THEN 'tabla'
                        WHEN 'i' THEN 'índice'
                        WHEN 'm' THEN 'vista materializada'
                        ELSE c.relkind::text END       AS type,
         pg_total_relation_size(c.oid) / 1073741824.0  AS size_gb,
         CASE WHEN t.n_live_tup + t.n_dead_tup > 0
              THEN round(100.0 * t.n_dead_tup / (t.n_live_tup + t.n_dead_tup))
              ELSE 0 END                               AS bloat_pct
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_stat_user_tables t ON t.relid = c.oid
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND c.relkind IN ('r', 'i', 'm')
  ORDER BY pg_total_relation_size(c.oid) DESC
  LIMIT 10;
`

export function createPostgresDriver(connectionString) {
  const pool = new Pool({
    connectionString,
    max: 4,
    application_name: 'sentinel-db',
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 10_000,
  })

  /** Muestras de latencia acumuladas en memoria para la serie. */
  const samples = []
  /** Última lectura cruda, para poder restar y obtener el intervalo. */
  let prev = null

  async function q(sql, params) {
    const { rows } = await pool.query(sql, params)
    return rows
  }

  /** `pg_stat_statements` puede no estar instalada: se degrada, no se cae. */
  async function hasStatStatements() {
    const rows = await q(
      `SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'`,
    )
    return rows.length > 0
  }

  return {
    name: 'postgres',

    async health() {
      const [{ now }] = await q('SELECT now()')
      const stats = await hasStatStatements()
      return {
        ok: true,
        driver: 'postgres',
        serverTime: now,
        statStatements: stats,
        note: stats ? undefined : 'pg_stat_statements no está instalada: sin histórico de consultas',
      }
    },

    async metrics() {
      const [base] = await q(METRICS_SQL)

      let mean = null
      let max = null
      if (await hasStatStatements()) {
        const [raw] = await q(LATENCY_SQL)
        const now = { total: Number(raw.total_ms), calls: Number(raw.calls) }
        max = Number(raw.max_ms)

        if (prev) {
          const dCalls = now.calls - prev.calls
          const dTotal = now.total - prev.total
          /* Si no hubo tráfico en el intervalo no hay latencia que informar:
             null, no cero. Cero diría «respondió al instante», que es falso.
             Un delta negativo significa que alguien hizo reset entre medias. */
          mean = dCalls > 0 && dTotal >= 0 ? Math.round((dTotal / dCalls) * 10) / 10 : null
        }
        prev = now
      }

      const point = {
        t: new Date().toTimeString().slice(0, 5),
        ts: Date.now(),
        // Media del INTERVALO entre esta lectura y la anterior, no acumulada.
        // La primera lectura no tiene con qué compararse: va en null.
        mean,
        p95: null, // pg_stat_statements no guarda percentiles
        max,       // máximo histórico desde el último reset, no del intervalo
        cpu: null, // la CPU del host no está en el motor: la aporta el exportador del nodo
        mem: null,
      }
      samples.push(point)
      if (samples.length > 120) samples.shift()

      return {
        series: [...samples],
        current: {
          ...point,
          connections: Number(base.connections),
          maxConnections: Number(base.max_connections),
          blocked: Number(base.blocked),
          deadlocks: Number(base.deadlocks),
        },
        notes: {
          mean: 'media del intervalo entre lecturas; pg_stat_statements no guarda percentiles',
          max: 'máximo histórico desde el último reset, no del intervalo',
          cpu: 'la CPU y la memoria del host no las sirve el motor',
        },
      }
    },

    async sessions() {
      const rows = await q(SESSIONS_SQL)
      const blockers = new Map()
      for (const r of rows) {
        for (const b of r.blocking_pids ?? []) {
          if (!blockers.has(b)) blockers.set(b, [])
          blockers.get(b).push(r.pid)
        }
      }

      return rows.map((r) => {
        const waiting = (r.blocking_pids ?? []).length > 0
        return {
          /* En PostgreSQL el pid ya identifica de forma única, pero el
             contrato pide una cadena opaca porque en Oracle RAC no basta
             un número: allí hacen falta instancia, sid y serial. */
          id: String(r.pid),
          label: 'PID',
          pid: r.pid,
          instance: null,
          user: r.user,
          host: r.host ?? 'local',
          db: r.db,
          state: waiting ? 'Locked' : r.state === 'idle' ? 'Idle' : 'Active',
          duration: r.duration ?? 0,
          waitFor: waiting ? String(r.blocking_pids[0]) : undefined,
          blocks: blockers.get(r.pid)?.map(String),
          waitEvent: r.wait_event_type ?? undefined,
          lockedTable: r.locked_table ?? undefined,
          query: r.query,
        }
      })
    },

    async slowQueries() {
      if (!(await hasStatStatements())) return []
      const rows = await q(SLOW_SQL)
      return rows.map((r) => ({
        id: r.id,
        pattern: r.pattern,
        calls: Number(r.calls),
        avgMs: Number(r.avg_ms),
        p95Ms: null,
        maxMs: Number(r.max_ms),
        stddevMs: Number(r.stddev_ms),
        cpuLoad: Number(r.load_pct ?? 0),
        rowsScanned: Number(r.rows),
        table: null,
        plan: null, // el plan exige EXPLAIN sobre la consulta: se pide aparte
      }))
    },

    async storage() {
      const [tablespaces, largest] = await Promise.all([
        q(TABLESPACES_SQL),
        q(LARGEST_SQL),
      ])
      return {
        engine: 'postgres',
        volumes: [],
        /* La FRA es de Oracle; el histórico de crecimiento exige una serie
           guardada que el motor no lleva. Van en null para que la interfaz
           omita esas tarjetas en vez de inventarlas. */
        fra: null,
        history: [],
        tablespaces: tablespaces.map((t) => ({
          name: t.name,
          usedGB: Number(t.used_gb),
          totalGB: null,
          objects: null,
        })),
        largest: largest.map((o) => ({
          name: o.name,
          type: o.type,
          sizeGB: Number(o.size_gb),
          bloatPct: Number(o.bloat_pct),
        })),
        notes: {
          totalGB: 'el tamaño total de un tablespace es del sistema de archivos, no del motor',
          bloatPct: 'aproximado desde n_dead_tup; para el real hace falta pgstattuple',
        },
      }
    },

    async killSession(id) {
      const pid = Number.parseInt(id, 10)
      if (!Number.isInteger(pid) || pid <= 0) {
        return { ok: false, reason: `identificador de sesión inválido: ${id}` }
      }
      const rows = await q('SELECT pg_terminate_backend($1) AS done', [pid])
      return { ok: Boolean(rows[0]?.done), id, pid, simulated: false }
    },

    /** Eventos en vivo: se muestrea la actividad y se emiten los cambios. */
    async pollActivity() {
      const rows = await q(
        `SELECT pid, usename AS "user", datname AS db, state, query,
                GREATEST(0, EXTRACT(EPOCH FROM (now() - query_start))::int * 1000) AS ms,
                cardinality(pg_blocking_pids(pid)) > 0 AS blocked
         FROM pg_stat_activity
         WHERE backend_type = 'client backend' AND state = 'active'
           AND pid <> pg_backend_pid()
         LIMIT 50`,
      )
      return rows.map((r) => ({
        at: new Date().toISOString(),
        kind: r.blocked ? 'lock' : 'query',
        user: r.user,
        db: r.db,
        sql: r.query,
        ms: Number(r.ms),
      }))
    },

    async close() {
      await pool.end()
    },
  }
}
