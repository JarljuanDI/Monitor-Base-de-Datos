import { useId } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { viz } from '../lib/theme.js'

/* Tooltip con crosshair — mejora la lectura, nunca es la única vía al dato. */
function ChartTooltip({ active, payload, label, unit }) {
  if (!active || !payload?.length) return null
  return (
    <div className="card-depth rounded-xl px-3 py-2">
      <p className="eyebrow mb-1.5 tabular-nums">{label}</p>
      <ul className="space-y-1">
        {payload.map((p) => (
          <li key={p.dataKey} className="flex items-center gap-2.5 text-[11.5px]">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: p.color }}
              aria-hidden="true"
            />
            <span className="text-ink-3">{p.name}</span>
            <span className="ml-auto font-medium text-ink tabular-nums">
              {p.value}
              {unit}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Marcador de anomalía: anillo + punto. La forma distingue, no solo el color. */
function AnomalyMark({ cx, cy }) {
  if (cx == null || cy == null) return null
  return (
    <g style={{ pointerEvents: 'none' }}>
      <circle cx={cx} cy={cy} r={9} fill={viz.status.critical} opacity={0.16} />
      <circle
        cx={cx}
        cy={cy}
        r={5}
        fill="none"
        stroke={viz.status.critical}
        strokeWidth={1.5}
      />
      <circle cx={cx} cy={cy} r={2} fill={viz.status.critical} />
    </g>
  )
}

/**
 * Serie temporal. Un solo eje Y por gráfico: medidas de escalas distintas
 * (ms y %) van en gráficos separados, nunca con doble eje.
 */
export default function TimeSeriesChart({
  data,
  series,
  unit = '',
  domain = [0, 'auto'],
  height = 200,
  incidentFrom,
  markPeak = false,
}) {
  const uid = useId().replace(/:/g, '')
  const latest = data.at(-1)

  /* Una serie cuyos valores son todos nulos no se dibuja. Pasa de verdad:
     PostgreSQL no da percentiles ni CPU del host, y pintar una leyenda
     «p95 —» junto a una línea invisible solo confunde. */
  const activas = series.filter((s) => data.some((d) => d[s.key] != null))

  // Pico de la serie principal: el punto que el ojo debe encontrar primero.
  const peakKey = activas.at(-1)?.key
  const peak =
    markPeak && peakKey
      ? data.reduce((best, d) => ((d[peakKey] ?? -Infinity) > (best[peakKey] ?? -Infinity) ? d : best), data[0])
      : null
  const peakValue = peak?.[peakKey]

  return (
    <div>
      {/* Leyenda con el valor actual: identidad + dato sin saturar el plot */}
      <ul className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        {activas.map((s) => (
          <li key={s.key} className="flex items-center gap-2 text-[11.5px]">
            <span
              className="h-0.5 w-3.5 shrink-0 rounded-full"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            <span className="text-ink-3">{s.label}</span>
            <span className="font-medium text-ink tabular-nums">
              {latest?.[s.key]}
              {unit}
            </span>
          </li>
        ))}
        {peakValue != null && (
          <li className="flex items-center gap-2 text-[11.5px]">
            <span
              className="size-2 shrink-0 rounded-full ring-2"
              style={{
                backgroundColor: viz.status.critical,
                '--tw-ring-color': `${viz.status.critical}40`,
              }}
              aria-hidden="true"
            />
            <span className="text-ink-3">pico</span>
            <span className="font-medium text-ink tabular-nums">
              {peakValue}
              {unit} · {peak.t}
            </span>
          </li>
        )}
      </ul>

      {data.length < 2 ? (
        <div
          className="flex items-center justify-center rounded-lg border border-line bg-plane"
          style={{ height }}
        >
          <p className="px-6 text-center text-[12px] leading-relaxed text-ink-3">
            Aún no hay serie que dibujar.
            <br />
            Las muestras se acumulan conforme el backend consulta al motor.
          </p>
        </div>
      ) : (
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: -18 }}>
            <defs>
              {/* Glow mínimo: le da cuerpo a la línea sin tapar el dato */}
              <filter id={`glow-${uid}`} x="-20%" y="-40%" width="140%" height="180%">
                <feDropShadow dx="0" dy="0" stdDeviation="3" floodOpacity="0.35" />
              </filter>
              <linearGradient id={`band-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={viz.status.critical} stopOpacity={0.16} />
                <stop offset="100%" stopColor={viz.status.critical} stopOpacity={0.02} />
              </linearGradient>
            </defs>

            <CartesianGrid stroke={viz.grid} strokeWidth={1} vertical={false} />

            {incidentFrom && (
              <ReferenceArea
                x1={incidentFrom}
                x2={data.at(-1).t}
                fill={`url(#band-${uid})`}
                stroke="none"
              />
            )}

            <XAxis
              dataKey="t"
              tick={{ fill: viz.inkMuted, fontSize: 10 }}
              tickLine={false}
              axisLine={{ stroke: viz.axis }}
              minTickGap={44}
              tickMargin={8}
            />
            <YAxis
              domain={domain}
              tick={{ fill: viz.inkMuted, fontSize: 10 }}
              tickLine={false}
              axisLine={false}
              width={40}
              tickCount={5}
            />
            <Tooltip
              content={<ChartTooltip unit={unit} />}
              cursor={{ stroke: viz.axis, strokeWidth: 1 }}
            />

            {activas.map((s) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: viz.surface }}
                isAnimationActive={false}
                filter={`url(#glow-${uid})`}
              />
            ))}

            {peakValue != null && (
              <ReferenceDot
                x={peak.t}
                y={peak[peakKey]}
                shape={<AnomalyMark />}
                isFront
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      )}
    </div>
  )
}
