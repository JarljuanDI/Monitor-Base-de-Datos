import { ArrowDown, ArrowRight, ArrowUp, Bot, Sparkles, TriangleAlert } from 'lucide-react'
import { Button, Card, CardHeader, Sparkline, StatusPill } from '../components/ui.jsx'
import { CardSkeleton, ErrorState, Refreshing } from '../components/states.jsx'
import TimeSeriesChart from '../components/charts.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { horaLocal } from '../lib/time.js'
import { healthLevels, viz } from '../lib/theme.js'

/* ---------------------------------------------------------------- */
/* Derivar los KPIs de la serie que sirve el backend                  */
/* ---------------------------------------------------------------- */

/** Un valor que el motor no sabe se muestra como «—», no como cero. */
const fmt = (v, unit = '') => (v === null || v === undefined ? '—' : `${v}${unit}`)

function buildKpis({ series, current, locked }) {
  const prev = series.at(-16) ?? series[0] ?? {}
  const delta = (key) =>
    current?.[key] != null && prev?.[key] != null ? current[key] - prev[key] : null

  const connPct = current?.maxConnections
    ? Math.round((current.connections / current.maxConnections) * 100)
    : null

  return [
    {
      id: 'health',
      kind: 'status',
      label: 'Salud general',
      value: locked > 0 ? 'Degradado' : 'Saludable',
      hint: locked > 0 ? `${locked} sesión bloqueada` : 'Sin incidentes activos',
      level: locked > 0 ? 'serious' : 'good',
    },
    {
      id: 'cpu',
      label: 'CPU / Memoria',
      value: fmt(current?.cpu, '%'),
      secondary: current?.mem == null ? 'sin datos del host' : `${current.mem}% memoria`,
      delta: delta('cpu'),
      unit: '%',
      level: current?.cpu > 85 ? 'critical' : current?.cpu > 70 ? 'warning' : 'good',
      spark: series.map((d) => d.cpu).filter((v) => v != null),
    },
    {
      id: 'conns',
      label: 'Conexiones activas',
      value: fmt(current?.connections),
      secondary: current?.maxConnections ? `de ${current.maxConnections} máx.` : '',
      delta: delta('connections'),
      level: connPct > 85 ? 'critical' : connPct > 70 ? 'warning' : 'good',
      spark: series.map((d) => d.connections).filter((v) => v != null),
    },
    {
      id: 'latency',
      label: 'Latencia promedio',
      value: fmt(current?.mean, ' ms'),
      secondary: current?.p95 == null ? 'p95 no disponible' : `p95 ${current.p95} ms`,
      delta: delta('mean'),
      unit: 'ms',
      level: current?.mean > 120 ? 'critical' : 'warning',
      spark: series.map((d) => d.mean).filter((v) => v != null),
    },
  ]
}

/* ---------------------------------------------------------------- */

function DeltaBadge({ delta, goodWhen = 'down', unit = '' }) {
  if (!delta) return null
  const up = delta > 0
  const isGood = goodWhen === 'down' ? !up : up
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums"
      style={{ color: isGood ? viz.status.good : viz.status.critical }}
    >
      <Icon size={11} strokeWidth={2.5} aria-hidden="true" />
      {Math.abs(delta)}
      {unit}
    </span>
  )
}

function KpiTile({ kpi }) {
  const token = healthLevels[kpi.level] ?? healthLevels.good
  return (
    <Card accent={kpi.level === 'critical'} className="p-4">
      <p className="eyebrow">{kpi.label}</p>

      {kpi.kind === 'status' ? (
        <>
          <div className="mt-2.5 flex items-center gap-2">
            <TriangleAlert
              size={20}
              strokeWidth={2}
              style={{ color: token.color }}
              aria-hidden="true"
            />
            <span
              className="text-[26px] leading-none font-semibold tracking-[-0.02em]"
              style={{ color: token.color }}
            >
              {kpi.value}
            </span>
          </div>
          <p className="mt-2 text-[11.5px] text-ink-3">{kpi.hint}</p>
        </>
      ) : (
        <>
          <div className="mt-2 flex items-end gap-2">
            <span className="text-[34px] leading-none font-semibold tracking-[-0.02em] text-ink">
              {kpi.value}
            </span>
            <DeltaBadge delta={kpi.delta} unit={kpi.unit} />
          </div>
          <div className="mt-2.5 flex items-end justify-between gap-3">
            <p className="text-[11.5px] text-ink-3">{kpi.secondary}</p>
            {kpi.spark?.length > 1 && <Sparkline values={kpi.spark} color={token.color} />}
          </div>
        </>
      )}
    </Card>
  )
}

/* ---------------------------------------------------------------- */

/**
 * Cuánto abarca cada punto de la gráfica.
 *
 * Al pedir 24 horas, el backend agrupa para no mandar 5.760 puntos, y cada
 * uno pasa a ser una media. Decirlo evita que alguien lea un punto de seis
 * minutos como si fuera una lectura instantánea — y explica por qué los
 * picos se suavizan al ampliar el rango.
 */
function detalleDelCubo(ms) {
  if (!ms || ms <= 20_000) return null
  const s = Math.round(ms / 1000)
  if (s < 60) return `media por ${s} s`
  const m = Math.round(s / 60)
  return `media por ${m} min`
}

export default function Overview({ metrics, sessionsRes, onAnalyze, onNavigate }) {
  const cubo = detalleDelCubo(metrics.data?.bucketMs)
  const series = metrics.data?.series ?? []
  const current = metrics.data?.current
  const sessions = sessionsRes.data?.sessions ?? []
  const locked = sessions.filter((s) => s.state === 'Locked')

  const firstLoad = !metrics.data
  const failed = metrics.error && !metrics.data

  /* Los mismos agentes que la vista de Agentes, no una lista aparte: la
     portada no puede contar una historia distinta de la pantalla de al lado. */
  const agentsRes = useResource(api.agents, { pollMs: 20_000 })
  const agentList = agentsRes.data?.agents ?? []
  const findings = agentList
    .filter((a) => a.running)
    .flatMap((a) => (a.findings ?? []).map((f) => ({ ...f, agent: a.name })))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 4)

  const analyzeHealth = () =>
    onAnalyze({
      kind: 'health',
      metrics: {
        mean: current?.mean,
        p95: current?.p95,
        cpu: current?.cpu,
        mem: current?.mem,
        connections: current?.connections,
        maxConnections: current?.maxConnections,
        locked: locked.length,
      },
    })

  if (failed) {
    return <ErrorState error={metrics.error} onRetry={metrics.reload} />
  }

  if (firstLoad) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-12 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="col-span-12 sm:col-span-6 xl:col-span-3">
              <CardSkeleton lines={3} />
            </div>
          ))}
          <div className="col-span-12 2xl:col-span-7">
            <CardSkeleton height={240} />
          </div>
          <div className="col-span-12 2xl:col-span-5">
            <CardSkeleton height={240} />
          </div>
        </div>
      </div>
    )
  }

  const kpis = buildKpis({ series, current, locked: locked.length })
  const incidentFrom = series.length > 20 ? series[Math.floor(series.length * 0.76)].t : null
  const hasCpu = series.some((d) => d.cpu != null)

  return (
    <div className="space-y-4">
      {/* Un fallo de refresco no borra lo que ya está en pantalla */}
      {metrics.error && <ErrorState error={metrics.error} onRetry={metrics.reload} compact />}

      {locked.length > 0 && (
        <div
          className="card-depth flex flex-wrap items-center gap-3 rounded-(--radius-card) px-4 py-3"
          style={{
            borderColor: `${viz.status.critical}3d`,
            backgroundImage: `linear-gradient(90deg, ${viz.status.critical}1a, transparent 55%)`,
          }}
        >
          <TriangleAlert
            size={16}
            style={{ color: viz.status.critical }}
            className="shrink-0"
            aria-hidden="true"
          />
          <p className="flex-1 text-[13px] text-ink-2">
            <strong className="font-semibold text-ink">Incidente activo:</strong>{' '}
            {locked.length} sesión bloqueada sobre{' '}
            <code className="font-mono text-[12px] text-code">
              {locked[0].lockedTable ?? 'una tabla'}
            </code>{' '}
            desde hace {Math.round(locked[0].duration / 60)} min.
          </p>
          <Button onClick={() => onNavigate('sessions')}>Ver sesiones</Button>
          <Button variant="primary" icon={Sparkles} onClick={analyzeHealth}>
            Analizar con IA
          </Button>
        </div>
      )}

      <Refreshing stale={metrics.stale}>
        <div className="grid grid-cols-12 gap-4">
          {kpis.map((k) => (
            <div key={k.id} className="col-span-12 sm:col-span-6 xl:col-span-3">
              <KpiTile kpi={k} />
            </div>
          ))}

          <Card className="col-span-12 2xl:col-span-7">
            <CardHeader
              title="Latencia de consultas"
              subtitle={`Milisegundos${cubo ? ` · ${cubo}` : ''}`}
              actions={
                current?.mean > 120 ? (
                  <StatusPill level="serious" label="sobre umbral" />
                ) : null
              }
            />
            <div className="p-5">
              <TimeSeriesChart
                data={series}
                unit=" ms"
                incidentFrom={incidentFrom}
                markPeak
                series={[
                  { key: 'mean', label: 'media', color: viz.series[0] },
                  { key: 'p95', label: 'p95', color: viz.series[1] },
                ]}
              />
            </div>
          </Card>

          <Card className="col-span-12 2xl:col-span-5">
            <CardHeader
              title="Recursos del host"
              subtitle={`Porcentaje de uso${cubo ? ` · ${cubo}` : ''}`}
              actions={current?.cpu > 85 ? <StatusPill level="warning" label="CPU alta" /> : null}
            />
            <div className="p-5">
              {hasCpu ? (
                <TimeSeriesChart
                  data={series}
                  unit="%"
                  domain={[0, 100]}
                  incidentFrom={incidentFrom}
                  series={[
                    { key: 'cpu', label: 'CPU', color: viz.series[2] },
                    { key: 'mem', label: 'Memoria', color: viz.series[3] },
                  ]}
                />
              ) : (
                <p className="py-12 text-center text-[12px] leading-relaxed text-ink-3">
                  El motor no sirve CPU ni memoria del host.
                  <br />
                  Hacen falta del exportador del nodo.
                </p>
              )}
            </div>
          </Card>

          <Card className="col-span-12">
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Bot size={14} className="text-accent-text" aria-hidden="true" />
                  Últimos hallazgos de los agentes
                </span>
              }
              subtitle={
                agentList.length
                  ? `${agentList.filter((a) => a.running).length} de ${agentList.length} agentes vigilando en paralelo`
                  : 'Consultando a los agentes…'
              }
              actions={
                <Button icon={ArrowRight} onClick={() => onNavigate('agents')}>
                  Ver agentes
                </Button>
              }
            />
            {findings.length === 0 ? (
              <p className="px-5 py-8 text-center text-[12px] text-ink-3">
                {agentsRes.loading
                  ? 'Preguntando a los agentes…'
                  : 'Ningún agente ha encontrado nada en su última pasada.'}
              </p>
            ) : (
            <ul className="grid grid-cols-1 divide-y divide-line lg:grid-cols-2 lg:divide-y-0">
              {findings.map((f, i) => (
                <li
                  key={f.id}
                  className={`flex gap-3 px-5 py-3.5 ${i % 2 === 0 ? 'lg:border-r lg:border-line' : ''} ${i < 2 ? 'lg:border-b lg:border-line' : ''}`}
                >
                  <span
                    className="mt-1.5 size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: viz.status[f.level] }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <p className="truncate text-[12.5px] font-medium text-ink">{f.title}</p>
                      <span className="ml-auto shrink-0 font-mono text-[10.5px] text-ink-3 tabular-nums">
                        {horaLocal(f.at)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-3">{f.detail}</p>
                    <p className="mt-1 text-[10.5px] text-ink-3">{f.agent}</p>
                  </div>
                </li>
              ))}
            </ul>
            )}
          </Card>
        </div>
      </Refreshing>
    </div>
  )
}
