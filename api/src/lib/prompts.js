import { sanitize } from './redact.js'

/**
 * Construcción de prompts. Vive en el backend, no en el navegador: así el
 * saneado de datos no se puede saltar desde las herramientas del desarrollador.
 */

export const SYSTEM = `Eres un DBA senior con experiencia en producción.

Responde en español, directo y accionable. Estructura la respuesta así:
1. Diagnóstico: la causa raíz, distinguiéndola de los síntomas.
2. Acción inmediata: el SQL exacto, en un bloque \`\`\`sql.
3. Prevención: qué evita que vuelva a pasar.

Reglas:
- Si varios síntomas comparten una causa, dilo y no los trates por separado.
- Marca cuándo una acción es destructiva o irreversible.
- Si los datos no alcanzan para concluir, di qué falta en vez de inventar.
- Los literales llegan tapados como ••• por política de privacidad: es
  esperado, no lo señales como un problema ni pidas los valores reales.`

const nf = (n) => new Intl.NumberFormat('es-CL').format(n)

function buildDeadlock(ctx, clean) {
  const { session = {}, blocker = {} } = ctx
  return [
    '## Incidente: bloqueo de transacción',
    `- PID bloqueado: ${session.pid} (${session.user})`,
    `- Esperando a: PID ${blocker.pid ?? '—'} (${blocker.user ?? '—'})`,
    `- Tabla en conflicto: ${session.lockedTable ?? '—'}`,
    `- Tiempo en espera: ${session.duration ?? '—'} s`,
    '',
    '### Query bloqueada',
    '```sql',
    clean(session.query),
    '```',
    '',
    '### Query bloqueadora',
    '```sql',
    clean(blocker.query ?? '-- no disponible'),
    '```',
    '',
    'Explica la causa raíz, si conviene terminar alguna sesión y cómo evitarlo.',
  ]
}

function buildSlowQuery(ctx, clean) {
  const q = ctx.query ?? {}
  return [
    '## Incidente: consulta lenta',
    `- Tabla principal: ${q.table ?? '—'}`,
    `- Llamadas: ${nf(q.calls ?? 0)}`,
    `- Tiempo medio: ${nf(q.avgMs ?? 0)} ms · p95: ${nf(q.p95Ms ?? 0)} ms`,
    `- Filas escaneadas por llamada: ${nf(q.rowsScanned ?? 0)}`,
    '',
    '### Patrón',
    '```sql',
    clean(q.pattern),
    '```',
    '',
    '### Plan de ejecución',
    '```',
    clean(q.plan ?? '-- no disponible'),
    '```',
    '',
    'Identifica el cuello de botella y entrega el DDL de optimización.',
  ]
}

function buildStorage(ctx) {
  const s = ctx.summary ?? {}
  return [
    `## Revisión de almacenamiento (${ctx.engine === 'oracle' ? 'Oracle' : 'PostgreSQL'})`,
    `- Ocupación: ${Math.round(s.totalUsed ?? 0)} de ${Math.round(s.totalCap ?? 0)} GB`,
    `- Crecimiento: ${(s.perDay ?? 0).toFixed(1)} GB/día`,
    `- Más apretado: ${s.tightest} al ${s.tightestPct}% (se llena en ~${s.daysLeft} días)`,
    s.fra ? `- FRA: ${s.fra.usedGB} de ${s.fra.totalGB} GB` : '- FRA: no aplica',
    '',
    '### Objetos mayores',
    ...(s.largest ?? []).map((o) => `- ${o.name} (${o.type}): ${o.sizeGB} GB · bloat ${o.bloatPct}%`),
    '',
    'Indica qué se llena primero y qué espacio se recupera sin riesgo.',
  ]
}

function buildAgents(ctx) {
  return [
    '## Hallazgos de los agentes de vigilancia',
    ctx.only ? `Agente: ${ctx.only}` : 'Todos los agentes activos',
    '',
    ...(ctx.findings ?? []).map(
      (f) => `- [${String(f.level).toUpperCase()}] ${f.at} · ${f.agent}: ${f.title} — ${f.detail}`,
    ),
    '',
    'Correlaciona: separa causa raíz de síntomas y ordena las acciones por impacto.',
  ]
}

function buildHealth(ctx) {
  const m = ctx.metrics ?? {}
  return [
    '## Revisión general de salud',
    `- Latencia media: ${m.mean} ms · p95: ${m.p95 ?? 'no disponible'} ms`,
    `- CPU: ${m.cpu}% · Memoria: ${m.mem}%`,
    `- Conexiones: ${m.connections} de ${m.maxConnections}`,
    `- Sesiones bloqueadas: ${m.locked}`,
    '',
    'Prioriza los riesgos por impacto y entrega los comandos de mitigación.',
  ]
}

const BUILDERS = {
  deadlock: buildDeadlock,
  'slow-query': buildSlowQuery,
  storage: buildStorage,
  agents: buildAgents,
  health: buildHealth,
}

/**
 * Arma el prompt desde el contexto, saneando todo el SQL por el camino.
 *
 * @returns {{ok: true, prompt: string, redacted: boolean} | {ok: false, blockedBy: string}}
 */
export function buildPrompt(ctx, { redact = true, excluded = [] } = {}) {
  /* Sin contexto no hay nada que diagnosticar. Devolverlo como error del
     cliente y no reventar dentro del constructor. */
  if (!ctx || typeof ctx !== 'object') {
    return { ok: false, invalid: 'falta el contexto del diagnóstico' }
  }

  const kind = ctx.kind ?? 'health'
  const builder = BUILDERS[kind] ?? buildHealth

  let blocked = null
  const clean = (sql) => {
    const out = sanitize(sql, { redact, excluded })
    if (!out.ok) {
      blocked = out.blockedBy
      return ''
    }
    return out.text
  }

  const lines = builder(ctx, clean)
  if (blocked) return { ok: false, blockedBy: blocked }

  return { ok: true, kind, redacted: redact, prompt: lines.join('\n') }
}
