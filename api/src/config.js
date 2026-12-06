/**
 * Configuración del backend. Todo lo sensible vive aquí, leído del entorno:
 * ni la API key ni la cadena de conexión salen nunca hacia el navegador.
 */

const env = process.env

function bool(value, fallback = false) {
  if (value === undefined) return fallback
  return /^(1|true|yes|on)$/i.test(value)
}

function int(value, fallback) {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) ? n : fallback
}

export const config = {
  port: int(env.PORT, 8787),
  host: env.HOST ?? '0.0.0.0',

  /* Cada cuánto el backend toma una muestra de métricas y la guarda. No
     tiene nada que ver con cada cuánto refresca el navegador: la serie
     existe aunque no haya nadie mirando. */
  sampleSeconds: int(env.SAMPLE_SECONDS, 15),

  /** Sin DATABASE_URL arranca con el driver simulado: se puede probar sin base. */
  databaseUrl: env.DATABASE_URL ?? '',
  /**
   * El motor sale del esquema de la URL, no de otra variable aparte:
   * `postgres://…` u `oracle://usuario:clave@host:1521/servicio`. Una sola
   * cosa que configurar y ninguna forma de que las dos se contradigan.
   */
  get driver() {
    if (!this.databaseUrl) return 'mock'
    return /^oracle:/i.test(this.databaseUrl) ? 'oracle' : 'postgres'
  },

  /** Permisos que el operador concede de forma explícita. */
  allowKill: bool(env.ALLOW_KILL_SESSION, false),
  allowExecute: bool(env.ALLOW_EXECUTE_SCRIPT, false),

  anthropic: {
    apiKey: env.ANTHROPIC_API_KEY ?? '',
    get configured() {
      return Boolean(this.apiKey)
    },
    model: env.AI_MODEL ?? 'claude-opus-5-5',
    effort: env.AI_EFFORT ?? 'high',
    maxTokens: int(env.AI_MAX_TOKENS, 8000),
  },

  /**
   * Privacidad: por defecto se tapan los literales antes de enviar nada al
   * modelo. Desactivarlo es una decisión consciente del operador.
   */
  redact: bool(env.AI_REDACT, true),
  excludedObjects: (env.AI_EXCLUDED_OBJECTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),

  corsOrigin: env.CORS_ORIGIN ?? '',

  /**
   * Autenticación. Las sesiones viven en memoria del backend, así que
   * reiniciarlo echa a todo el mundo: para un monitor interno eso es
   * preferible a no poder revocar una sesión.
   */
  auth: {
    cookieName: env.COOKIE_NAME ?? 'sentinel_sid',
    /* En http://localhost tiene que ir en false o el navegador descarta la
       cookie y no se puede entrar. Detras de HTTPS, en true. */
    cookieSecure: bool(env.COOKIE_SECURE, false),
    idleMinutes: int(env.SESSION_IDLE_MINUTES, 480),
    maxHours: int(env.SESSION_MAX_HOURS, 24),
  },

  /**
   * Latido hacia un vigilante externo. Sin esto, si Sentinel se cae nadie
   * se entera: el silencio se parece demasiado a que todo va bien.
   * Healthchecks.io, Cronitor o uno propio.
   */
  heartbeat: {
    url: env.HEARTBEAT_URL ?? '',
    seconds: int(env.HEARTBEAT_SECONDS, 60),
  },

  /* nginx reescribe la IP de origen en X-Forwarded-For. Sin esto, la
     auditoría registra la IP del proxy para todo el mundo y el freno a la
     fuerza bruta cuenta a toda la oficina como un solo atacante. */
  trustProxy: bool(env.TRUST_PROXY, true),
}

/** Lo que el frontend puede saber. Ni un secreto aquí. */
export function publicConfig() {
  return {
    driver: config.driver,
    demo: config.driver === 'mock',
    ai: {
      configured: config.anthropic.configured,
      provider: 'Anthropic',
      model: config.anthropic.model,
      effort: config.anthropic.effort,
      maxTokens: config.anthropic.maxTokens,
    },
    privacy: {
      redact: config.redact,
      excludedObjects: config.excludedObjects,
    },
    permissions: {
      killSession: config.allowKill,
      executeScript: config.allowExecute,
    },
    session: {
      idleMinutes: config.auth.idleMinutes,
      maxHours: config.auth.maxHours,
    },
    /* La URL completa NO sale: lleva un identificador que es la credencial
       para silenciar la alarma. Solo si está puesta y hacia dónde apunta. */
    heartbeat: {
      configured: Boolean(config.heartbeat.url),
      everySeconds: config.heartbeat.seconds,
    },
  }
}
