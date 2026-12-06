/**
 * Capa de acceso al LLM.
 *
 * Siempre llama al backend — nunca al proveedor directamente, porque la API
 * key vive allí y el navegador no debe verla. La ruta es relativa, igual que
 * el resto del cliente: la resuelve el proxy de Vite o nginx.
 *
 * Quién decide si la respuesta es real o simulada es el backend: sin
 * `ANTHROPIC_API_KEY` devuelve un texto de demostración por el mismo
 * streaming. Así la cadena completa (contexto, redacción, transmisión) se
 * ejercita igual, y no hay dos caminos distintos que mantener.
 */

const ENDPOINT = import.meta.env.VITE_AI_ENDPOINT || '/api/diagnose'

/* ------------------------------------------------------------------ */
/* Construcción del prompt a partir del contexto de la base de datos    */
/* ------------------------------------------------------------------ */

const ROLE =
  'Actúa como DBA Senior especializado en PostgreSQL en producción. ' +
  'Responde en español, con un diagnóstico breve y un script SQL accionable.'

export function buildPrompt(ctx) {
  if (!ctx) return ''

  if (ctx.kind === 'deadlock') {
    const { session, blocker } = ctx
    return [
      ROLE,
      '',
      '## Incidente: bloqueo de transacción',
      /* El motor decide si se llama PID o SID, y en RAC importa de qué nodo
         viene: un diagnóstico que cite un SID sin su instancia manda al DBA
         a buscar en el nodo equivocado. */
      `- ${session.label ?? 'PID'} bloqueado: ${session.pid}${session.instance != null ? ` (nodo ${session.instance})` : ''} (${session.user}@${session.host})`,
      `- Esperando a: ${blocker?.label ?? session.label ?? 'PID'} ${blocker?.pid ?? '—'}${blocker?.instance != null ? ` (nodo ${blocker.instance})` : ''} (${blocker?.user ?? '—'})`,
      `- Tabla en conflicto: ${session.lockedTable}`,
      `- Base de datos: ${session.db}`,
      `- Tiempo en espera: ${session.duration}s`,
      '',
      '### Query bloqueada',
      '```sql',
      session.query,
      '```',
      '',
      '### Query bloqueadora',
      '```sql',
      blocker?.query ?? '-- no disponible',
      '```',
      '',
      'Explica la causa raíz, indica si conviene terminar alguna sesión y ' +
        'propón una mitigación permanente.',
    ].join('\n')
  }

  if (ctx.kind === 'slow-query') {
    const q = ctx.query
    return [
      ROLE,
      '',
      '## Incidente: consulta lenta',
      `- Tabla principal: ${q.table}`,
      `- Llamadas (1 h): ${q.calls.toLocaleString('es-CL')}`,
      `- Tiempo medio: ${q.avgMs} ms · p95: ${q.p95Ms} ms`,
      `- Filas escaneadas por llamada: ${q.rowsScanned.toLocaleString('es-CL')}`,
      `- Carga de CPU atribuida: ${q.cpuLoad}%`,
      '',
      '### Patrón de consulta',
      '```sql',
      q.pattern,
      '```',
      '',
      '### Plan de ejecución',
      '```',
      q.plan,
      '```',
      '',
      'Identifica el cuello de botella y entrega el DDL de optimización.',
    ].join('\n')
  }

  if (ctx.kind === 'agents') {
    return [
      ROLE,
      '',
      '## Hallazgos de los agentes de vigilancia',
      ctx.only ? `Agente: ${ctx.only}` : 'Todos los agentes activos',
      '',
      ...ctx.findings.map(
        (f) => `- [${f.level.toUpperCase()}] ${f.at} · ${f.agent}: ${f.title} — ${f.detail}`,
      ),
      '',
      'Correlaciona los hallazgos: distingue causa raíz de síntomas, descarta los ' +
        'que sean consecuencia de otro, y ordena las acciones por impacto.',
    ].join('\n')
  }

  if (ctx.kind === 'storage') {
    const s = ctx.summary
    return [
      ROLE,
      '',
      `## Revisión de almacenamiento (${ctx.engine === 'oracle' ? 'Oracle' : 'PostgreSQL'})`,
      `- Ocupación total: ${Math.round(s.totalUsed)} de ${Math.round(s.totalCap)} GB`,
      `- Crecimiento medio: ${s.perDay.toFixed(1)} GB/día`,
      `- Más apretado: ${s.tightest} al ${s.tightestPct}% (se llena en ~${s.daysLeft} días)`,
      s.fra
        ? `- FRA: ${s.fra.usedGB} de ${s.fra.totalGB} GB · retención ${s.fra.retentionDays} días`
        : '- FRA: no aplica a este motor',
      '',
      '### Objetos mayores',
      ...s.largest.map((o) => `- ${o.name} (${o.type}): ${o.sizeGB} GB · bloat ${o.bloatPct}%`),
      '',
      'Indica qué se llena primero, qué espacio se puede recuperar sin riesgo y ' +
        'qué conviene archivar o purgar.',
    ].join('\n')
  }

  // kind === 'health'
  const m = ctx.metrics
  return [
    ROLE,
    '',
    '## Revisión general de salud',
    `- Latencia media: ${m.mean} ms · p95: ${m.p95 ?? 'no disponible'} ms`,
    `- CPU: ${m.cpu}% · Memoria: ${m.mem}%`,
    `- Conexiones activas: ${m.connections} de ${m.maxConnections}`,
    `- Sesiones bloqueadas: ${m.locked}`,
    '',
    'Prioriza los riesgos de mayor impacto y entrega los comandos de mitigación.',
  ].join('\n')
}

export function contextLabel(ctx) {
  if (!ctx) return 'Sin contexto'
  if (ctx.kind === 'deadlock')
    return `Deadlock · ${ctx.session.label ?? 'PID'} ${ctx.session.pid}`
  if (ctx.kind === 'slow-query') return `Query lenta · ${ctx.query.table}`
  if (ctx.kind === 'storage') return `Almacenamiento · ${ctx.summary.tightest}`
  if (ctx.kind === 'agents')
    return ctx.only ? `Agente · ${ctx.only}` : `Agentes · ${ctx.findings.length} hallazgos`
  return 'Salud general del clúster'
}

/* ------------------------------------------------------------------ */
/* Ejecución                                                            */
/* ------------------------------------------------------------------ */

/**
 * @param {{prompt: string, kind: string, onToken?: (partial: string) => void,
 *          signal?: AbortSignal}} options
 * @returns {Promise<string>} respuesta completa en Markdown
 */
export async function runDiagnosis({ prompt, kind, context, onToken, signal }) {
  let res
  try {
    /* Se envía también el contexto: el backend reconstruye y sanea el prompt
       desde ahí. El texto editado viaja igual, pero pasa por el mismo filtro
       de redacción — que vive en el servidor justo para que no se pueda
       saltar desde aquí. */
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, kind, context }),
      signal,
    })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    throw new Error(
      'No se pudo conectar con el backend. ¿Está corriendo en el puerto 8787?',
    )
  }

  if (!res.ok) {
    /* El backend explica por qué rechazó: un objeto excluido, por ejemplo. */
    let detail = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body?.error) {
        detail = body.blockedBy
          ? `${body.error} (${body.blockedBy})`
          : body.error
      }
    } catch {
      /* la respuesta no era JSON: nos quedamos con el código */
    }
    throw new Error(detail)
  }

  // Respuesta en streaming (text/event-stream o texto plano por chunks)
  if (res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let acc = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      acc += decoder.decode(value, { stream: true })
      onToken?.(acc)
    }
    return acc
  }

  const { content } = await res.json()
  onToken?.(content)
  return content
}
