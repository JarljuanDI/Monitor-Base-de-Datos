import { AGENTS } from './checks.js'
import { registrarHallazgos } from '../lib/historia.js'
import { getThresholds, load } from '../lib/store.js'
import { logGrouped, sendTo } from '../lib/notify.js'
import { record } from '../lib/audit.js'

/**
 * Planificador de agentes.
 *
 * Cada agente corre en su propia cadencia, guarda lo que encuentra y, cuando
 * toca, dispara notificaciones según las reglas.
 *
 * Control de ruido, que es lo que separa una herramienta usable de una que
 * la gente silencia a la semana:
 *
 * - La **primera** vez que aparece un hallazgo se notifica.
 * - Mientras siga apareciendo, se calla durante `cooldownMin`. Un incidente
 *   que dura una hora no son 360 correos.
 * - Las repeticiones dentro de ese silencio se registran como «agrupada»,
 *   no se tiran: quien mire el historial tiene que poder ver que el problema
 *   seguía ahí.
 * - Fuera del horario laboral, si está activado, solo pasa lo crítico.
 */

const SEVERITY_RANK = { good: 0, warning: 1, critical: 2 }
const MIN_RANK = { all: 0, warning: 1, critical: 2 }

const state = new Map()
const timers = new Map()

/** Última notificación y último registro agrupado, por id de hallazgo. */
const notified = new Map()
const grouped = new Map()

function init() {
  for (const a of AGENTS) {
    state.set(a.id, {
      id: a.id,
      name: a.name,
      scope: a.scope,
      icon: a.icon,
      every: a.every,
      source: a.source,
      running: true,
      lastRun: null,
      lastError: null,
      checks: 0,
      findings: [],
    })
  }
}
init()

function dentroDeHorarioSilencioso(noise) {
  if (!noise.quietHours) return false
  const [fromH, fromM] = String(noise.quietFrom ?? '22:00').split(':').map(Number)
  const [toH, toM] = String(noise.quietTo ?? '07:00').split(':').map(Number)
  const now = new Date()
  const mins = now.getHours() * 60 + now.getMinutes()
  const from = fromH * 60 + fromM
  const to = toH * 60 + toM
  // El tramo cruza la medianoche en el caso normal (22:00 → 07:00).
  return from > to ? mins >= from || mins < to : mins >= from && mins < to
}

async function dispatch(agent, findings) {
  if (findings.length === 0) return

  const cfg = await load()
  const rule = cfg.rules[agent.source]
  if (!rule || rule.severity === 'off') return

  const minRank = MIN_RANK[rule.severity] ?? 2
  const quiet = dentroDeHorarioSilencioso(cfg.noise)
  const cooldownMs = (cfg.noise.cooldownMin ?? 30) * 60_000
  const groupMs = (cfg.noise.groupWindowMin ?? 10) * 60_000
  const now = Date.now()

  const canales = rule.channels.filter((c) => cfg.channels[c]?.enabled)
  if (canales.length === 0) return

  for (const f of findings) {
    if ((SEVERITY_RANK[f.level] ?? 0) < minRank) continue
    if (quiet && f.level !== 'critical') continue

    const last = notified.get(f.id) ?? 0
    if (now - last < cooldownMs) {
      /* Sigue ocurriendo pero estamos en silencio. Se deja constancia, sin
         inundar: como mucho una entrada por ventana de agrupación. */
      const lastGroup = grouped.get(f.id) ?? 0
      if (now - lastGroup >= groupMs) {
        grouped.set(f.id, now)
        for (const c of canales) {
          logGrouped({
            channel: c,
            severity: f.level,
            title: f.title,
            note: `Sigue activo. En silencio hasta ${Math.ceil((cooldownMs - (now - last)) / 60000)} min más.`,
          })
        }
      }
      continue
    }

    notified.set(f.id, now)
    const msg = {
      severity: f.level,
      title: f.title,
      detail: f.detail,
      source: agent.name,
      instance: process.env.INSTANCE_NAME ?? 'instancia monitoreada',
      at: new Date().toISOString(),
      link: process.env.PUBLIC_URL ?? '',
    }

    for (const c of canales) {
      const res = await sendTo(c, msg)
      await record({
        action: 'alert',
        agent: agent.id,
        finding: f.id,
        level: f.level,
        channel: c,
        result: res.ok ? 'sent' : 'failed',
        detail: res.detail,
      })
    }
  }
}

/** Agentes con una pasada todavía en curso. */
const enCurso = new Set()

async function runOnce(driver, agent) {
  const s = state.get(agent.id)
  if (!s?.running) return

  /* Un canal lento puede hacer que una pasada dure más que la cadencia del
     agente. Sin esta guardia se solaparían y el mismo hallazgo saldría dos
     veces. Se salta el tick: el siguiente llega en segundos. */
  if (enCurso.has(agent.id)) return
  enCurso.add(agent.id)

  try {
    const th = await getThresholds()
    const findings = await agent.run(driver, th)
    s.findings = findings
    s.lastRun = new Date().toISOString()
    s.lastError = null
    s.checks += 1

    /* Al histórico solo se escribe cuando la pasada fue bien. Si el agente
       hubiera fallado, cerrar sus incidentes afirmaría que se arreglaron,
       y lo único que sabemos es que no pudimos mirar. */
    try {
      registrarHallazgos(agent.id, findings)
    } catch (err) {
      /* Perder el histórico no puede dejar sin vigilancia: el agente sigue
         detectando y notificando aunque SQLite se queje. */
      logger?.warn?.(`no se pudo guardar el histórico de ${agent.id}: ${err.message}`)
    }

    await dispatch(agent, findings)
  } catch (err) {
    s.lastError = err.message
    s.lastRun = new Date().toISOString()
    s.checks += 1
    /* Un agente que falla no se calla: su error aparece en la interfaz
       junto a los demás, porque «sin hallazgos» y «no pude mirar» no
       significan lo mismo. */
  } finally {
    enCurso.delete(agent.id)
  }
}

let logger = null

export function startAgents(driver, { log } = {}) {
  logger = log
  for (const agent of AGENTS) {
    // Primera pasada escalonada: no lanzar las cinco a la vez al arrancar.
    const delay = 1500 + AGENTS.indexOf(agent) * 700
    setTimeout(() => {
      runOnce(driver, agent)
      timers.set(agent.id, setInterval(() => runOnce(driver, agent), agent.everyMs))
    }, delay)
  }
  log?.info(`agentes activos: ${AGENTS.map((a) => a.id).join(', ')}`)
}

export function stopAgents() {
  for (const t of timers.values()) clearInterval(t)
  timers.clear()
}

export function listAgents() {
  return [...state.values()]
}

export function setRunning(id, running) {
  const s = state.get(id)
  if (!s) return null
  s.running = running
  if (!running) s.findings = []
  return s
}
