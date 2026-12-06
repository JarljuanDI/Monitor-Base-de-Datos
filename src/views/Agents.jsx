import { useState } from 'react'
import {
  Activity,
  Bot,
  CirclePause,
  CirclePlay,
  Database,
  Lock,
  Search,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { Button, Card, CardHeader, StatusPill } from '../components/ui.jsx'
import { CardSkeleton, ErrorState, Refreshing } from '../components/states.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { motivoBloqueo, puedeOperar } from '../lib/roles.js'
import { horaLocal, horaSegLocal } from '../lib/time.js'
import { viz } from '../lib/theme.js'

const ICONS = { search: Search, activity: Activity, lock: Lock, database: Database }

const LEVEL_LABEL = { critical: 'Crítico', warning: 'Atención', good: 'Normal' }

function Finding({ finding }) {
  const color = viz.status[finding.level] ?? viz.status.warning
  return (
    <li className="row-in flex gap-3 border-t border-line px-5 py-3">
      <span
        className="mt-1.5 size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="text-[12.5px] font-medium text-ink">{finding.title}</p>
          <span className="ml-auto shrink-0 font-mono text-[10.5px] text-ink-3 tabular-nums">
            {horaLocal(finding.at)}
          </span>
        </div>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-3">{finding.detail}</p>
        <span className="sr-only">Severidad: {LEVEL_LABEL[finding.level]}</span>
      </div>
    </li>
  )
}

function AgentCard({ agent, busy, bloqueo, onToggle, onAnalyze }) {
  const Icon = ICONS[agent.icon] ?? Bot
  const running = agent.running
  const findings = agent.findings ?? []
  const critical = findings.filter((f) => f.level === 'critical').length
  const level = !running ? 'good' : agent.lastError || critical ? 'critical' : 'warning'

  return (
    <Card accent={running && (critical > 0 || Boolean(agent.lastError))} className="flex flex-col">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Icon size={14} className="text-accent-text" aria-hidden="true" />
            {agent.name}
          </span>
        }
        subtitle={agent.scope}
        actions={
          <StatusPill
            level={level}
            label={
              !running
                ? 'Pausado'
                : agent.lastError
                  ? 'Sin poder mirar'
                  : critical
                    ? `${critical} crítico${critical === 1 ? '' : 's'}`
                    : 'Vigilando'
            }
          />
        }
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
        <Meta label="Cada" value={agent.every} />
        <Meta label="Última pasada" value={running ? horaSegLocal(agent.lastRun) : '—'} />
        <Meta label="Revisiones" value={(agent.checks ?? 0).toLocaleString('es-CL')} />
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            icon={running ? CirclePause : CirclePlay}
            onClick={onToggle}
            disabled={busy || Boolean(bloqueo)}
            title={bloqueo}
            aria-label={running ? `Pausar ${agent.name}` : `Activar ${agent.name}`}
          >
            {running ? 'Pausar' : 'Activar'}
          </Button>
        </div>
      </div>

      {/* Un agente que falla no se calla: «sin hallazgos» y «no pude mirar»
          no significan lo mismo, y confundirlos da falsa tranquilidad. */}
      {running && agent.lastError ? (
        <div
          className="flex flex-1 items-start gap-2.5 border-t px-5 py-4"
          style={{
            borderColor: 'var(--color-line)',
            backgroundColor: `${viz.status.critical}0f`,
          }}
          role="alert"
        >
          <TriangleAlert
            size={14}
            className="mt-0.5 shrink-0"
            style={{ color: viz.status.critical }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-[12.5px] text-ink">La última revisión falló</p>
            <p className="mt-0.5 font-mono text-[11px] leading-relaxed break-words text-ink-3">
              {agent.lastError}
            </p>
          </div>
        </div>
      ) : running && findings.length > 0 ? (
        <ul className="flex-1">
          {findings.map((f) => (
            <Finding key={f.id} finding={f} />
          ))}
        </ul>
      ) : (
        <p className="flex-1 border-t border-line px-5 py-6 text-center text-[12px] text-ink-3">
          {running ? 'Sin hallazgos en esta ventana.' : 'Agente pausado: no está revisando.'}
        </p>
      )}

      {running && findings.length > 0 && !agent.lastError && (
        <div className="border-t border-line px-5 py-3">
          <Button variant="ghost" icon={Sparkles} onClick={onAnalyze} className="w-full">
            Enviar hallazgos al diagnóstico IA
          </Button>
        </div>
      )}
    </Card>
  )
}

function Meta({ label, value }) {
  return (
    <div className="leading-tight">
      <p className="text-[10px] tracking-wide text-ink-3">{label}</p>
      <p className="text-[12px] text-ink-2 tabular-nums">{value}</p>
    </div>
  )
}

export default function Agents({ onAnalyze, user }) {
  /* Un visor ve lo que encuentran los agentes, pero no los para: dejar la
     base sin vigilancia es una decisión operativa. */
  const bloqueo = puedeOperar(user) ? undefined : motivoBloqueo(user, 'operator')
  /* Los agentes corren en el backend, no en esta pestaña: cerrarla no los
     detiene. Aquí solo se consulta qué llevan encontrado. */
  const { data, error, loading, stale, reload } = useResource(api.agents, { pollMs: 10_000 })
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)

  const toggle = async (agent) => {
    setBusy(agent.id)
    setActionError(null)
    try {
      await api.setAgentRunning(agent.id, !agent.running)
      await reload()
    } catch (err) {
      setActionError(err)
    } finally {
      setBusy(null)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <CardSkeleton height={74} />
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          <CardSkeleton height={260} />
          <CardSkeleton height={260} />
          <CardSkeleton height={260} />
          <CardSkeleton height={260} />
        </div>
      </div>
    )
  }

  if (error && !data) return <ErrorState error={error} onRetry={reload} />
  if (!data) return null

  const agents = data.agents ?? []
  const active = agents.filter((a) => a.running)
  const allFindings = active.flatMap((a) =>
    (a.findings ?? []).map((f) => ({ ...f, agent: a.name })),
  )
  const criticals = allFindings.filter((f) => f.level === 'critical').length

  return (
    <Refreshing stale={stale}>
      <div className="space-y-4">
        {(error || actionError) && (
          <ErrorState error={actionError ?? error} onRetry={reload} compact />
        )}

        {/* Resumen de la flota */}
        <Card
          accent={criticals > 0}
          className="flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
              <Bot size={17} aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <p className="text-[13px] font-semibold text-ink">
                {active.length} de {agents.length} agentes vigilando
              </p>
              <p className="text-[11.5px] text-ink-3">
                Corren en el backend: siguen revisando con esta pestaña cerrada
              </p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-6">
            <div className="leading-tight">
              <p className="text-[10.5px] tracking-wide text-ink-3">Hallazgos</p>
              <p className="text-[18px] font-semibold text-ink tabular-nums">
                {allFindings.length}
              </p>
            </div>
            <div className="leading-tight">
              <p className="text-[10.5px] tracking-wide text-ink-3">Críticos</p>
              <p
                className="text-[18px] font-semibold tabular-nums"
                style={{ color: criticals ? viz.status.critical : 'var(--color-ink)' }}
              >
                {criticals}
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            icon={Sparkles}
            disabled={allFindings.length === 0}
            onClick={() => onAnalyze({ kind: 'agents', findings: allFindings })}
          >
            Correlacionar todo con IA
          </Button>
        </Card>

        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          {agents.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              busy={busy === agent.id}
              bloqueo={bloqueo}
              onToggle={() => toggle(agent)}
              onAnalyze={() =>
                onAnalyze({
                  kind: 'agents',
                  findings: (agent.findings ?? []).map((f) => ({ ...f, agent: agent.name })),
                  only: agent.name,
                })
              }
            />
          ))}
        </div>
      </div>
    </Refreshing>
  )
}
