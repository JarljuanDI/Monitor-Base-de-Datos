import {
  Archive,
  HardDrive,
  Layers,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  TriangleAlert,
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
import { Button, Card, CardHeader, StatusPill } from '../components/ui.jsx'
import { CardSkeleton, EmptyState, ErrorState, Refreshing } from '../components/states.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { levelForPct } from '../lib/thresholds.js'
import { viz } from '../lib/theme.js'

const nf = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })

/**
 * Tamaño con la unidad que le corresponde.
 *
 * Todo venía en GB, y una tabla de 53 MB se mostraba como «0 GB»: parece que
 * la aplicación no lee nada cuando en realidad lee bien. Por debajo de 1 GB
 * se baja a MB, y por debajo de 1 MB a KB.
 */
function fmtSize(gb) {
  if (gb == null) return '—'
  if (gb >= 1) return `${nf.format(gb)} GB`
  const mb = gb * 1024
  if (mb >= 1) return `${nf.format(mb)} MB`
  return `${nf.format(mb * 1024)} KB`
}

/**
 * Fila de capacidad. Cuando el total es desconocido (en PostgreSQL el tamaño
 * de un tablespace lo manda el sistema de archivos, no el motor) se enseña lo
 * usado y se omite la barra: un porcentaje inventado sería peor que nada.
 */
function CapacityRow({ label, sublabel, usedGB, totalGB, limit, extra }) {
  const known = totalGB != null && totalGB > 0
  const pct = known ? Math.round((usedGB / totalGB) * 100) : null
  const level = known ? levelForPct(pct, limit) : 'good'
  const color = level === 'good' ? viz.series[0] : viz.status[level]

  return (
    <li className="px-5 py-3.5">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate font-mono text-[12px] text-ink">{label}</p>
          {sublabel && <p className="truncate text-[11px] text-ink-3">{sublabel}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[12.5px] font-medium text-ink tabular-nums">
            {known ? `${fmtSize(usedGB)} / ${fmtSize(totalGB)}` : fmtSize(usedGB)}
          </p>
          {known ? (
            <p className="text-[11px] tabular-nums" style={{ color }}>
              {pct}% ocupado
            </p>
          ) : (
            <p className="text-[11px] text-ink-3">total desconocido</p>
          )}
        </div>
      </div>

      {known ? (
        <div
          className="relative h-2 w-full overflow-hidden rounded-full bg-plane"
          role="img"
          aria-label={`${label}: ${pct} por ciento ocupado, umbral ${limit} por ciento`}
        >
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${pct}%`, backgroundColor: color }}
          />
          <span
            className="absolute top-0 h-full w-px"
            style={{ left: `${limit}%`, backgroundColor: viz.ink2, opacity: 0.55 }}
            aria-hidden="true"
          />
        </div>
      ) : (
        <p className="text-[11px] leading-relaxed text-ink-3">
          El motor no conoce el tamaño del volumen: lo aporta el sistema de archivos.
        </p>
      )}

      {extra && <p className="mt-1.5 text-[11px] text-ink-3">{extra}</p>}
    </li>
  )
}

function Tile({ icon: Icon, label, value, hint, tone }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2">
        <Icon size={13} className="text-ink-3" aria-hidden="true" />
        <p className="eyebrow">{label}</p>
      </div>
      <p
        className="mt-2 text-[26px] leading-none font-semibold tracking-[-0.02em]"
        style={{ color: tone ?? 'var(--color-ink)' }}
      >
        {value}
      </p>
      <p className="mt-2 text-[11.5px] text-ink-3">{hint}</p>
    </Card>
  )
}

function GrowthTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="card-depth rounded-xl px-3 py-2">
      <p className="eyebrow mb-1">{label}</p>
      <p className="text-[12px] font-medium text-ink tabular-nums">
        {nf.format(payload[0].value)} GB usados
      </p>
    </div>
  )
}

/* ---------------------------------------------------------------- */

export default function Storage({ thresholds, onAnalyze, onNavigate }) {
  const resource = useResource(api.storage, { pollMs: 60_000 })
  const data = resource.data
  const limit = thresholds.storage
  const fraLimit = thresholds.fra

  if (resource.error && !data) {
    return <ErrorState error={resource.error} onRetry={resource.reload} />
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} lines={2} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          <CardSkeleton height={200} />
          <CardSkeleton height={200} />
        </div>
      </div>
    )
  }

  const volumes = data.volumes ?? []
  const tablespaces = data.tablespaces ?? []
  const largest = data.largest ?? []
  const history = data.history ?? []

  const sized = volumes.filter((v) => v.totalGB)
  const totalUsed = sized.reduce((s, v) => s + v.usedGB, 0)
  const totalCap = sized.reduce((s, v) => s + v.totalGB, 0)

  const withTotal = tablespaces.filter((t) => t.totalGB)
  const tightest = withTotal.length
    ? [...withTotal].sort((a, b) => b.usedGB / b.totalGB - a.usedGB / a.totalGB)[0]
    : null
  const tightestPct = tightest ? Math.round((tightest.usedGB / tightest.totalGB) * 100) : null

  const perDay =
    history.length > 1
      ? (history.at(-1).usedGB - history[0].usedGB) / (history.length - 1)
      : null
  const daysLeft =
    tightest && perDay > 0
      ? Math.max(0, Math.round((tightest.totalGB - tightest.usedGB) / perDay))
      : null

  const fraPct = data.fra ? Math.round((data.fra.usedGB / data.fra.totalGB) * 100) : null

  const analyze = () =>
    onAnalyze({
      kind: 'storage',
      engine: data.engine,
      summary: {
        totalUsed,
        totalCap,
        perDay: perDay ?? 0,
        tightest: tightest?.name ?? '—',
        tightestPct,
        daysLeft,
        fra: data.fra,
        largest: largest.slice(0, 3),
      },
    })

  return (
    <div className="space-y-4">
      {resource.error && <ErrorState error={resource.error} onRetry={resource.reload} compact />}

      <Refreshing stale={resource.stale}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Tile
              icon={HardDrive}
              label="Ocupación total"
              value={totalCap ? `${Math.round((totalUsed / totalCap) * 100)}%` : '—'}
              hint={totalCap ? `${fmtSize(totalUsed)} de ${fmtSize(totalCap)}` : 'sin volúmenes con tamaño conocido'}
            />
            <Tile
              icon={TrendingUp}
              label="Crecimiento"
              value={perDay != null ? fmtSize(perDay) : '—'}
              hint={perDay != null ? 'Promedio diario, últimos 30 días' : 'sin histórico guardado'}
            />
            <Tile
              icon={TriangleAlert}
              label="Días hasta llenar"
              value={daysLeft ?? '—'}
              hint={tightest ? `${tightest.name} es el primero en agotarse` : 'sin datos suficientes'}
              tone={daysLeft != null && daysLeft < 14 ? viz.status.critical : undefined}
            />
            <Tile
              icon={Layers}
              label="Objeto mayor"
              value={largest[0] ? fmtSize(largest[0].sizeGB) : '—'}
              hint={largest[0]?.name ?? 'sin datos'}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
            {volumes.length > 0 && (
              <Card>
                <CardHeader
                  title="Volúmenes"
                  subtitle={data.engine === 'oracle' ? 'Diskgroups de ASM' : 'Puntos de montaje'}
                  actions={<span className="text-[11px] text-ink-3">umbral {limit}%</span>}
                />
                <ul className="divide-y divide-line">
                  {volumes.map((v) => (
                    <CapacityRow
                      key={v.name}
                      label={v.name}
                      sublabel={v.mount}
                      usedGB={v.usedGB}
                      totalGB={v.totalGB}
                      limit={limit}
                    />
                  ))}
                </ul>
              </Card>
            )}

            <Card>
              <CardHeader
                title="Tablespaces"
                subtitle={`${tablespaces.length} tablespaces`}
                actions={
                  tightest ? (
                    <StatusPill
                      level={levelForPct(tightestPct, limit)}
                      label={`${tightest.name} al ${tightestPct}%`}
                    />
                  ) : null
                }
              />
              {tablespaces.length === 0 ? (
                <EmptyState title="Sin tablespaces visibles" />
              ) : (
                <ul className="divide-y divide-line">
                  {tablespaces.map((ts) => (
                    <CapacityRow
                      key={ts.name}
                      label={ts.name}
                      sublabel={ts.objects != null ? `${nf.format(ts.objects)} objetos` : undefined}
                      usedGB={ts.usedGB}
                      totalGB={ts.totalGB}
                      limit={limit}
                      extra={
                        ts.autoextend === false
                          ? 'Sin autoextend: al llenarse, las escrituras fallan'
                          : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </Card>

            {data.fra && (
              <Card accent={fraPct >= fraLimit}>
                <CardHeader
                  title="Fast Recovery Area"
                  subtitle={`Retención de ${data.fra.retentionDays} días`}
                  actions={
                    <StatusPill
                      level={levelForPct(fraPct, fraLimit)}
                      label={`${fraPct}% ocupada · umbral ${fraLimit}%`}
                      icon={Archive}
                    />
                  }
                />
                <div className="p-5">
                  <p className="mb-3 text-[12px] leading-relaxed text-ink-3">
                    Cuando la FRA se llena, la base deja de archivar redo y se detiene. Es la
                    causa más común de una parada por disco en Oracle.
                  </p>
                  <div className="relative flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-plane">
                    {data.fra.components.map((c, i) => (
                      <div
                        key={c.name}
                        style={{
                          width: `${(c.gb / data.fra.totalGB) * 100}%`,
                          backgroundColor: viz.series[i % viz.series.length],
                        }}
                        title={`${c.name}: ${nf.format(c.gb)} GB`}
                      />
                    ))}
                    <span
                      className="absolute top-0 h-full w-px"
                      style={{ left: `${fraLimit}%`, backgroundColor: viz.ink, opacity: 0.6 }}
                      aria-hidden="true"
                    />
                  </div>
                  <ul className="mt-4 space-y-2">
                    {data.fra.components.map((c, i) => (
                      <li key={c.name} className="flex items-center gap-2.5 text-[12px]">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: viz.series[i % viz.series.length] }}
                          aria-hidden="true"
                        />
                        <span className="text-ink-2">{c.name}</span>
                        <span className="ml-auto font-medium text-ink tabular-nums">
                          {fmtSize(c.gb)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Card>
            )}

            <Card>
              <CardHeader title="Crecimiento" subtitle="Espacio usado · últimos 30 días" />
              <div className="p-5">
                {history.length > 1 ? (
                  <div className="h-[200px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={history} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                        <defs>
                          <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={viz.series[0]} stopOpacity={0.28} />
                            <stop offset="100%" stopColor={viz.series[0]} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke={viz.grid} strokeWidth={1} vertical={false} />
                        <XAxis
                          dataKey="t"
                          tick={{ fill: viz.inkMuted, fontSize: 10 }}
                          tickLine={false}
                          axisLine={{ stroke: viz.axis }}
                          minTickGap={44}
                          tickMargin={8}
                        />
                        <YAxis
                          domain={['auto', 'auto']}
                          tick={{ fill: viz.inkMuted, fontSize: 10 }}
                          tickLine={false}
                          axisLine={false}
                          width={48}
                          tickCount={5}
                        />
                        <Tooltip
                          content={<GrowthTooltip />}
                          cursor={{ stroke: viz.axis, strokeWidth: 1 }}
                        />
                        <Area
                          type="monotone"
                          dataKey="usedGB"
                          name="GB usados"
                          stroke={viz.series[0]}
                          strokeWidth={2}
                          fill="url(#growthFill)"
                          dot={false}
                          activeDot={{ r: 4, strokeWidth: 2, stroke: viz.surface }}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <EmptyState
                    icon={TrendingUp}
                    title="Sin histórico de crecimiento"
                    detail="El motor no guarda una serie de tamaño en el tiempo. Hay que acumularla desde el backend para poder proyectar cuándo se llena."
                  />
                )}
              </div>
            </Card>

            <Card className="2xl:col-span-2">
              <CardHeader
                title="Objetos de mayor tamaño"
                subtitle="El bloat alto indica espacio recuperable con REINDEX o VACUUM FULL"
                actions={
                  <div className="flex items-center gap-2">
                    <Button icon={SlidersHorizontal} onClick={() => onNavigate('settings')}>
                      Ajustar umbrales
                    </Button>
                    <Button variant="primary" icon={Sparkles} onClick={analyze}>
                      Analizar con IA
                    </Button>
                  </div>
                }
              />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line">
                      {['Objeto', 'Tipo', 'Tamaño', 'Bloat', ''].map((h) => (
                        <th
                          key={h}
                          scope="col"
                          className="px-5 py-2.5 text-[11px] font-medium tracking-wider text-ink-3 uppercase"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {largest.map((o) => (
                      <tr key={o.name} className="border-b border-line last:border-0">
                        <td className="px-5 py-3 font-mono text-[12px] text-ink">{o.name}</td>
                        <td className="px-5 py-3 text-[12px] text-ink-3">{o.type}</td>
                        <td className="px-5 py-3 text-[12px] text-ink-2 tabular-nums">
                          {fmtSize(o.sizeGB)}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-plane">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${o.bloatPct}%`,
                                  backgroundColor:
                                    o.bloatPct >= 30 ? viz.status.warning : viz.series[0],
                                }}
                              />
                            </div>
                            <span className="text-[12px] text-ink-2 tabular-nums">
                              {o.bloatPct}%
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right">
                          {o.bloatPct >= 30 && (
                            <span className="text-[11px]" style={{ color: viz.status.warning }}>
                              ~{fmtSize((o.sizeGB * o.bloatPct) / 100)} recuperables
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.notes?.bloatPct && (
                <p className="border-t border-line px-5 py-3 text-[11.5px] text-ink-3">
                  {data.notes.bloatPct}.
                </p>
              )}
            </Card>
          </div>
        </div>
      </Refreshing>
    </div>
  )
}
