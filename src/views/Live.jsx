import { useMemo, useState } from 'react'
import {
  Activity,
  CirclePause,
  CirclePlay,
  Eraser,
  Link2,
  Lock,
  LogOut,
  Radio,
  Zap,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Button, Card, CardHeader } from '../components/ui.jsx'
import { EmptyState } from '../components/states.jsx'
import { useEventStream } from '../hooks/useEventStream.js'
import { viz } from '../lib/theme.js'

const MAX_ROWS = 60

const KIND_META = {
  query: { label: 'QUERY', icon: Zap, color: viz.series[0] },
  commit: { label: 'COMMIT', icon: Activity, color: viz.status.good },
  connect: { label: 'CONNECT', icon: Link2, color: viz.series[2] },
  disconnect: { label: 'DISCONNECT', icon: LogOut, color: viz.inkMuted },
  lock: { label: 'LOCK WAIT', icon: Lock, color: viz.status.critical },
}

/** Cada estado de la conexión dice algo distinto; conviene no mezclarlos. */
const STATUS_META = {
  connecting: { label: 'Conectando', color: viz.status.warning, pulse: false },
  live: { label: 'En vivo', color: viz.status.good, pulse: true },
  reconnecting: { label: 'Reconectando', color: viz.status.warning, pulse: true },
  paused: { label: 'Pausado', color: viz.inkMuted, pulse: false },
}

const STATUS_HINT = {
  connecting: 'Abriendo el stream con el backend…',
  live: 'Stream SSE desde el backend · se cierra al salir de esta vista',
  reconnecting: 'Se perdió la conexión. El navegador reintenta solo.',
  paused: 'La conexión está cerrada: no consume nada',
}

function FeedTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="card-depth rounded-xl px-3 py-2">
      <p className="eyebrow mb-1">{label}</p>
      <p className="text-[12px] font-medium text-ink tabular-nums">
        {payload[0].value} eventos
      </p>
    </div>
  )
}

function Stat({ label, value, tone }) {
  return (
    <div className="leading-tight">
      <p className="text-[10.5px] tracking-wide text-ink-3">{label}</p>
      <p
        className="text-[15px] font-semibold tabular-nums"
        style={{ color: tone ?? 'var(--color-ink)' }}
      >
        {value}
      </p>
    </div>
  )
}

export default function Live() {
  const [paused, setPaused] = useState(false)
  const { events, throughput, status, total, reset } = useEventStream('/api/events', {
    paused,
    max: MAX_ROWS,
  })

  const meta = STATUS_META[status]

  const stats = useMemo(() => {
    const queries = events.filter((e) => e.kind === 'query')
    const avg = queries.length
      ? Math.round(queries.reduce((s, e) => s + (e.ms ?? 0), 0) / queries.length)
      : 0
    return {
      avg,
      slow: queries.filter((e) => e.ms > 500).length,
      locks: events.filter((e) => e.kind === 'lock').length,
    }
  }, [events])

  return (
    <div className="space-y-4">
      {/* Estado del stream */}
      <Card
        accent={status === 'live'}
        className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-3.5"
      >
        <div className="flex items-center gap-2.5">
          <span
            className={`size-2 rounded-full ${meta.pulse && status === 'live' ? 'live-dot' : ''}`}
            style={{ backgroundColor: meta.color }}
            aria-hidden="true"
          />
          <span className="text-[13px] font-medium text-ink">{meta.label}</span>
          <span className="text-[11.5px] text-ink-3">{STATUS_HINT[status]}</span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-2">
          <Stat label="Eventos" value={total} />
          <Stat label="Latencia media" value={`${stats.avg} ms`} />
          <Stat
            label="Lentas (>500 ms)"
            value={stats.slow}
            tone={stats.slow ? viz.status.warning : undefined}
          />
          <Stat
            label="Esperas de lock"
            value={stats.locks}
            tone={stats.locks ? viz.status.critical : undefined}
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={paused ? 'primary' : 'ghost'}
            icon={paused ? CirclePlay : CirclePause}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? 'Reanudar' : 'Pausar'}
          </Button>
          <Button icon={Eraser} onClick={reset}>
            Limpiar
          </Button>
        </div>
      </Card>

      {/* Caudal */}
      <Card>
        <CardHeader
          title="Caudal de eventos"
          subtitle="Eventos por ventana de 2 segundos · ventana móvil"
        />
        <div className="p-5">
          <div className="h-[160px]">
            {throughput.length < 2 ? (
              <div className="flex h-full items-center justify-center">
                <p className="text-[12px] text-ink-3">
                  {paused ? 'Stream pausado.' : 'Esperando las primeras muestras…'}
                </p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={throughput} margin={{ top: 4, right: 8, bottom: 0, left: -24 }}>
                  <defs>
                    <linearGradient id="liveFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={viz.series[0]} stopOpacity={0.3} />
                      <stop offset="100%" stopColor={viz.series[0]} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={viz.grid} strokeWidth={1} vertical={false} />
                  <XAxis
                    dataKey="t"
                    tick={{ fill: viz.inkMuted, fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: viz.axis }}
                    minTickGap={40}
                    tickMargin={8}
                  />
                  <YAxis
                    tick={{ fill: viz.inkMuted, fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    width={40}
                  />
                  <Tooltip
                    content={<FeedTooltip />}
                    cursor={{ stroke: viz.axis, strokeWidth: 1 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="n"
                    name="Eventos"
                    stroke={viz.series[0]}
                    strokeWidth={2}
                    fill="url(#liveFill)"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: viz.surface }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </Card>

      {/* Feed */}
      <Card>
        <CardHeader
          title="Actividad"
          subtitle={`Últimos ${MAX_ROWS} eventos · lo más reciente arriba`}
          actions={
            <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
              <Radio size={12} aria-hidden="true" />
              {events.length} en pantalla
            </span>
          }
        />
        <div className="max-h-[480px] overflow-y-auto">
          {events.length === 0 ? (
            <EmptyState
              icon={Radio}
              title={paused ? 'Stream pausado' : 'Esperando actividad…'}
              detail={
                paused
                  ? 'La conexión está cerrada. Pulsa Reanudar para volver a abrirla.'
                  : 'Los eventos aparecerán aquí en cuanto el backend los emita.'
              }
            />
          ) : (
            <ul>
              {events.map((e) => {
                const kind = KIND_META[e.kind] ?? KIND_META.query
                const Icon = kind.icon
                const slow = e.kind === 'query' && e.ms > 500
                return (
                  <li
                    key={e.id}
                    className="row-in flex items-start gap-3 border-b border-line px-5 py-2.5 last:border-0"
                  >
                    <span className="mt-0.5 font-mono text-[11px] text-ink-3 tabular-nums">
                      {e.at.toTimeString().slice(0, 8)}
                    </span>
                    <span
                      className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide"
                      style={{ color: kind.color, backgroundColor: `${kind.color}18` }}
                    >
                      <Icon size={10} aria-hidden="true" />
                      {kind.label}
                    </span>
                    <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-2">
                      {e.sql}
                    </code>
                    <span className="shrink-0 text-[11px] text-ink-3">{e.user}</span>
                    {e.ms > 0 && (
                      <span
                        className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums"
                        style={{ color: slow ? viz.status.warning : viz.ink2 }}
                      >
                        {e.ms} ms
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </Card>
    </div>
  )
}
