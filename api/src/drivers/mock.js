/**
 * Driver simulado. Permite levantar y probar el backend entero sin una base
 * de datos delante — igual que el panel de IA responde sin API key.
 *
 * Los datos son deterministas salvo el stream en vivo, que sí varía.
 */

function mulberry32(seed) {
  return function () {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function series() {
  const rand = mulberry32(20261018)
  const now = Date.now()
  const out = []
  let mean = 42
  let cpu = 38
  let mem = 61

  for (let i = 59; i >= 0; i--) {
    const at = new Date(now - i * 60_000)
    const progress = (59 - i) / 59
    const spike = progress > 0.74 ? (progress - 0.74) * 4 : 0

    mean = Math.min(240, Math.max(28, mean + (rand() - 0.48) * 6 + spike * 34))
    cpu = Math.min(97, Math.max(22, cpu + (rand() - 0.47) * 5 + spike * 46))
    mem = Math.min(94, Math.max(48, mem + (rand() - 0.5) * 2.2 + spike * 9))

    out.push({
      t: at.toTimeString().slice(0, 5),
      ts: at.getTime(),
      mean: Math.round(mean),
      p95: Math.round(mean * (2.1 + rand() * 0.5)),
      cpu: Math.round(cpu),
      mem: Math.round(mem),
    })
  }
  return out
}

/** Crecimiento de disco de los últimos 30 días. */
function growth(seed, startGB, perDay) {
  const rand = mulberry32(seed)
  const out = []
  let gb = startGB
  for (let d = 29; d >= 0; d--) {
    const at = new Date(Date.now() - d * 86_400_000)
    gb += perDay * (0.6 + rand() * 0.9)
    out.push({
      t: `${at.getDate()}/${at.getMonth() + 1}`,
      ts: at.getTime(),
      usedGB: Math.round(gb * 10) / 10,
    })
  }
  return out
}

const SESSIONS = [
  {
    pid: 4052, user: 'app_checkout', host: '10.0.3.41', db: 'prod_sales',
    state: 'Locked', duration: 412, waitFor: 3188, lockedTable: 'orders',
    query: "UPDATE orders SET status = 'PAID', paid_at = NOW() WHERE id = 88213 AND tenant_id = 42;",
  },
  {
    pid: 3188, user: 'app_billing', host: '10.0.3.52', db: 'prod_sales',
    state: 'Active', duration: 487, lockedTable: 'orders', blocks: [4052],
    query: 'UPDATE order_items SET qty = qty - 1 WHERE order_id = 88213;',
  },
  {
    pid: 2914, user: 'reporting', host: '10.0.7.19', db: 'prod_sales',
    state: 'Active', duration: 96,
    query: 'SELECT customer_id, SUM(total) FROM orders WHERE created_at > NOW() - INTERVAL \'30 days\' GROUP BY 1;',
  },
  {
    pid: 2871, user: 'app_catalog', host: '10.0.3.12', db: 'prod_catalog',
    state: 'Active', duration: 4, query: 'SELECT * FROM products WHERE sku = $1 LIMIT 1;',
  },
  {
    pid: 2655, user: 'app_catalog', host: '10.0.3.13', db: 'prod_catalog',
    state: 'Idle', duration: 311, query: '-- idle in transaction',
  },
  {
    pid: 2410, user: 'etl_nightly', host: '10.0.9.4', db: 'warehouse',
    state: 'Active', duration: 1240, query: 'INSERT INTO fact_sales SELECT ... FROM staging_sales;',
  },
]

const SLOW = [
  { id: 'q1', pattern: 'SELECT customer_id, SUM(total) FROM orders WHERE created_at > $1 GROUP BY $2', calls: 1284, avgMs: 1840, p95Ms: 3410, maxMs: 4120, cpuLoad: 31, rowsScanned: 4120000, table: 'orders', plan: 'Seq Scan on orders  (cost=0.00..91240.00 rows=4120000)' },
  { id: 'q2', pattern: 'SELECT * FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1', calls: 48910, avgMs: 412, p95Ms: 980, maxMs: 1210, cpuLoad: 22, rowsScanned: 880000, table: 'order_items', plan: 'Nested Loop  (cost=0.43..18210.55 rows=880000)' },
  { id: 'q3', pattern: 'UPDATE orders SET status = $1 WHERE id = $2 AND tenant_id = $3', calls: 22401, avgMs: 304, p95Ms: 2900, maxMs: 3400, cpuLoad: 14, rowsScanned: 22401, table: 'orders', plan: 'Index Scan using orders_pkey  (lock wait 2.4s avg)' },
  { id: 'q4', pattern: 'SELECT COUNT(*) FROM events WHERE payload->>$1 = $2', calls: 9120, avgMs: 268, p95Ms: 701, maxMs: 980, cpuLoad: 9, rowsScanned: 2010000, table: 'events', plan: 'Seq Scan on events  (JSONB sin índice GIN)' },
  { id: 'q5', pattern: 'SELECT * FROM products WHERE sku = $1 LIMIT $2', calls: 310204, avgMs: 11, p95Ms: 29, maxMs: 61, cpuLoad: 6, rowsScanned: 310204, table: 'products', plan: 'Index Scan using products_sku_key' },
]

const LIVE = [
  { kind: 'query', user: 'app_catalog', db: 'prod_catalog', sql: 'SELECT * FROM products WHERE sku = $1 LIMIT 1', ms: [2, 14] },
  { kind: 'query', user: 'app_checkout', db: 'prod_sales', sql: 'INSERT INTO orders (tenant_id, customer_id, total) VALUES ($1, $2, $3)', ms: [6, 28] },
  { kind: 'query', user: 'app_checkout', db: 'prod_sales', sql: 'UPDATE orders SET status = $1 WHERE id = $2', ms: [40, 320] },
  { kind: 'query', user: 'reporting', db: 'prod_sales', sql: 'SELECT customer_id, SUM(total) FROM orders WHERE created_at > $1 GROUP BY 1', ms: [900, 3400] },
  { kind: 'commit', user: 'app_checkout', db: 'prod_sales', sql: 'COMMIT', ms: [1, 6] },
  { kind: 'lock', user: 'app_checkout', db: 'prod_sales', sql: 'espera de lock sobre orders', ms: [120, 900] },
  { kind: 'connect', user: 'app_catalog', db: 'prod_catalog', sql: 'conexión establecida', ms: [0, 0] },
  { kind: 'disconnect', user: 'readonly_bi', db: 'prod_sales', sql: 'sesión cerrada', ms: [0, 0] },
]

let seq = 0
const killed = new Set()

export function createMockDriver() {
  return {
    name: 'mock',

    async health() {
      return { ok: true, driver: 'mock', note: 'sin base de datos: datos simulados' }
    },

    async metrics() {
      const data = series()
      const last = data.at(-1)
      return {
        series: data,
        current: { ...last, connections: 184, maxConnections: 250 },
      }
    },

    async sessions() {
      return SESSIONS.map((s) => {
        const base = {
          ...s,
          id: String(s.pid),
          label: 'PID',
          instance: null,
          waitFor: s.waitFor ? String(s.waitFor) : undefined,
          blocks: s.blocks?.map(String),
        }
        if (killed.has(s.pid)) return { ...base, state: 'Terminated', waitFor: undefined }
        if (s.waitFor && killed.has(s.waitFor)) {
          return { ...base, state: 'Active', waitFor: undefined, justFreed: true }
        }
        return base
      })
    },

    async slowQueries() {
      return SLOW
    },

    async storage() {
      return {
        engine: 'postgres',
        volumes: [
          { name: '/var/lib/postgresql/data', usedGB: 712, totalGB: 1024, mount: 'nvme0n1p2' },
          { name: '/var/lib/postgresql/wal', usedGB: 58, totalGB: 128, mount: 'nvme1n1p1' },
          { name: '/backup', usedGB: 1840, totalGB: 4096, mount: 'nfs-backup' },
        ],
        tablespaces: [
          { name: 'pg_default', usedGB: 486, totalGB: 700, objects: 1284 },
          { name: 'ts_orders', usedGB: 198, totalGB: 220, objects: 46 },
          { name: 'ts_events', usedGB: 142, totalGB: 160, objects: 12 },
          { name: 'ts_archive', usedGB: 61, totalGB: 400, objects: 310 },
        ],
        /* La FRA es de Oracle: en PostgreSQL no aplica y va en null para que
           la interfaz no pinte una tarjeta vacía. */
        fra: null,
        largest: [
          { name: 'events', type: 'tabla', sizeGB: 142.4, bloatPct: 31 },
          { name: 'orders', type: 'tabla', sizeGB: 96.2, bloatPct: 12 },
          { name: 'idx_events_payload', type: 'índice', sizeGB: 38.7, bloatPct: 44 },
          { name: 'order_items', type: 'tabla', sizeGB: 34.1, bloatPct: 8 },
          { name: 'orders_pkey', type: 'índice', sizeGB: 11.9, bloatPct: 6 },
        ],
        history: growth(991, 640, 2.4),
      }
    },

    async killSession(id) {
      const pid = Number.parseInt(id, 10)
      const target = SESSIONS.find((s) => s.pid === pid)
      if (!target) return { ok: false, reason: 'no existe esa sesión' }
      killed.add(pid)
      return { ok: true, id, pid, simulated: true }
    },

    /** Genera un evento del stream en vivo. */
    nextEvent() {
      const tpl = LIVE[Math.floor(Math.random() * LIVE.length)]
      const [lo, hi] = tpl.ms
      return {
        id: ++seq,
        at: new Date().toISOString(),
        kind: tpl.kind,
        user: tpl.user,
        db: tpl.db,
        sql: tpl.sql,
        ms: lo === hi ? lo : Math.round(lo + Math.random() * (hi - lo)),
      }
    },

    async close() {},
  }
}
