import { useState } from 'react'
import { Activity, CircleCheck, Database, History, Lock, Search, Sparkles } from 'lucide-react'
import { Button, Card, CardHeader, StatusPill } from '../components/ui.jsx'
import { CardSkeleton, EmptyState, ErrorState, Refreshing } from '../components/states.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { viz } from '../lib/theme.js'

/* Los agentes del backend, con su icono. */
const AGENTES = {
  locks: { label: 'Bloqueos', icon: Lock },
  performance: { label: 'Rendimiento', icon: Activity },
  queries: { label: 'Consultas', icon: Search },
  storage: { label: 'Almacenamiento', icon: Database },
  availability: { label: 'Disponibilidad', icon: Activity },
}

/* Un historial se mira en días, no en minutos: el selector de la cabecera
   sirve para las gráficas, este para los incidentes. */
const RANGOS = [
  { id: '24h', label: '24 h' },
  { id: '7d', label: '7 días' },
  { id: '30d', label: '30 días' },
]

const NIVEL = { critical: 'Crítico', warning: 'Atención', good: 'Normal' }

/** «2 h 14 min», «45 s». Sin decimales: nadie necesita el milisegundo. */
function duracion(ms) {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const resto = m % 60
  if (h < 24) return resto ? `${h} h ${resto} min` : `${h} h`
  const d = Math.floor(h / 24)
  return `${d} d ${h % 24} h`
}

function fecha(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const hoy = new Date().toDateString() === d.toDateString()
  const hora = d.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return hoy
    ? `Hoy ${hora}`
    : `${d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })} ${hora}`
}

/* ---------------------------------------------------------------- */

function Fila({ inc, onAnalyze }) {
  const meta = AGENTES[inc.agente] ?? { label: inc.agente, icon: History }
  const Icon = meta.icon
  const abierto = !inc.cerrado
  const color = viz.status[inc.nivel] ?? viz.status.warning

  return (
    <li className="row-in flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-line px-5 py-3.5 last:border-0">
      <span
        className="mt-1.5 size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: abierto ? color : viz.inkMuted }}
        aria-hidden="true"
      />

      <div className="min-w-[14rem] flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <p className="text-[12.5px] font-medium text-ink">{inc.titulo}</p>
          {abierto ? (
            <StatusPill level={inc.nivel} label={`Abierto · ${NIVEL[inc.nivel] ?? inc.nivel}`} />
          ) : (
            <StatusPill level="good" label="Resuelto" icon={CircleCheck} />
          )}
        </div>
        {inc.detalle && (
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-3">{inc.detalle}</p>
        )}
        <p className="mt-1 flex items-center gap-1.5 text-[10.5px] text-ink-3">
          <Icon size={11} aria-hidden="true" />
          {meta.label}
        </p>
      </div>

      <div className="flex shrink-0 gap-6">
        <Dato label="Empezó" valor={fecha(inc.abierto)} />
        <Dato
          label={abierto ? 'Lleva' : 'Duró'}
          valor={duracion(inc.duracionMs)}
          destacado={abierto}
        />
        <Dato label="Detectado" valor={`${inc.veces}×`} />
      </div>

      {abierto && (
        <Button
          variant="ghost"
          icon={Sparkles}
          onClick={() =>
            onAnalyze({
              kind: 'agents',
              findings: [
                { id: inc.clave, level: inc.nivel, title: inc.titulo, detail: inc.detalle, agent: meta.label },
              ],
              only: meta.label,
            })
          }
        >
          Analizar
        </Button>
      )}
    </li>
  )
}

function Dato({ label, valor, destacado = false }) {
  return (
    <div className="leading-tight">
      <p className="text-[10px] tracking-wide text-ink-3">{label}</p>
      <p
        className="text-[12px] tabular-nums"
        style={{ color: destacado ? 'var(--color-ink)' : undefined }}
      >
        {valor}
      </p>
    </div>
  )
}

/* ---------------------------------------------------------------- */

export default function Incidents({ onAnalyze }) {
  const [rango, setRango] = useState('24h')
  const [soloAbiertos, setSoloAbiertos] = useState(false)

  const { data, error, loading, stale, reload } = useResource(
    (s) => api.incidents(rango, soloAbiertos, s),
    { pollMs: 30_000, deps: [rango, soloAbiertos] },
  )

  if (loading) {
    return (
      <div className="space-y-4">
        <CardSkeleton height={74} />
        <CardSkeleton height={380} />
      </div>
    )
  }
  if (error && !data) return <ErrorState error={error} onRetry={reload} />
  if (!data) return null

  const { incidents = [], summary = {} } = data

  return (
    <Refreshing stale={stale}>
      <div className="space-y-4">
        <Card
          accent={summary.abiertos > 0}
          className="flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
              <History size={17} aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <p className="text-[13px] font-semibold text-ink">
                {summary.total} incidente{summary.total === 1 ? '' : 's'} en el periodo
              </p>
              <p className="text-[11.5px] text-ink-3">
                Guardados en disco: sobreviven al reinicio del backend
              </p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-6">
            <Resumen label="Abiertos" valor={summary.abiertos} alerta={summary.abiertos > 0} />
            <Resumen label="Críticos" valor={summary.criticos} alerta={summary.criticos > 0} />
            <Resumen
              label="El más largo"
              valor={summary.peorMs ? duracion(summary.peorMs) : '—'}
            />
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Historial"
            subtitle="Cada problema una vez, con lo que duró y cuántas veces se detectó"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSoloAbiertos((v) => !v)}
                  aria-pressed={soloAbiertos}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors duration-150 ${
                    soloAbiertos
                      ? 'border-accent/50 bg-accent/15 text-accent-text'
                      : 'border-line text-ink-3 hover:border-line-2 hover:text-ink'
                  }`}
                >
                  Solo abiertos
                </button>
                <div className="flex gap-1 rounded-lg border border-line p-0.5">
                  {RANGOS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRango(r.id)}
                      aria-pressed={rango === r.id}
                      className={`cursor-pointer rounded-md px-2.5 py-1 text-[11.5px] transition-colors duration-150 ${
                        rango === r.id
                          ? 'bg-elevated font-medium text-ink'
                          : 'text-ink-3 hover:text-ink'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            }
          />

          {incidents.length === 0 ? (
            <EmptyState
              title={soloAbiertos ? 'Nada abierto ahora mismo' : 'Sin incidentes en el periodo'}
              detail={
                soloAbiertos
                  ? 'Ningún agente tiene un hallazgo activo. Quita el filtro para ver los ya resueltos.'
                  : 'Los agentes no han encontrado nada en esta ventana. Si acabas de levantar el backend, el histórico empieza aquí.'
              }
              icon={CircleCheck}
            />
          ) : (
            <ul>
              {incidents.map((inc) => (
                <Fila key={inc.id} inc={inc} onAnalyze={onAnalyze} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Refreshing>
  )
}

function Resumen({ label, valor, alerta = false }) {
  return (
    <div className="leading-tight">
      <p className="text-[10.5px] tracking-wide text-ink-3">{label}</p>
      <p
        className="text-[18px] font-semibold tabular-nums"
        style={{ color: alerta ? viz.status.critical : 'var(--color-ink)' }}
      >
        {valor}
      </p>
    </div>
  )
}
