import { useMemo, useState } from 'react'
import { CircleCheck, Search, Sparkles, TriangleAlert, XCircle } from 'lucide-react'
import { Button, Card, CardHeader, CodeBlock, StatusPill } from '../components/ui.jsx'
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  Refreshing,
  RowsSkeleton,
} from '../components/states.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { findSimilar, normalize } from '../lib/querySearch.js'
import { viz } from '../lib/theme.js'

const nf = new Intl.NumberFormat('es-CL')

const VERDICT = {
  good: { level: 'good', label: 'Rinde bien', icon: CircleCheck },
  warn: { level: 'warning', label: 'Aceptable', icon: TriangleAlert },
  bad: { level: 'critical', label: 'Rinde mal', icon: XCircle },
}

/** El veredicto sale del tiempo medio, no de una etiqueta inventada. */
const verdictOf = (avgMs) => (avgMs > 250 ? 'bad' : avgMs > 100 ? 'warn' : 'good')

const EXAMPLE = `SELECT customer_id, SUM(total)
FROM orders
WHERE created_at > '2026-09-01'
GROUP BY customer_id`

/** `pg_stat_statements` no guarda percentiles: se enseña lo que sí hay. */
function TailStat({ q }) {
  if (q.p95Ms != null) {
    return (
      <>
        p95 <span className="text-ink-2 tabular-nums">{nf.format(q.p95Ms)} ms</span>
      </>
    )
  }
  if (q.maxMs != null) {
    return (
      <>
        máx <span className="text-ink-2 tabular-nums">{nf.format(q.maxMs)} ms</span>
      </>
    )
  }
  return null
}

/* ---------------------------------------------------------------- */

function LoadBar({ value, max }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-plane">
        <div
          className="h-full rounded-full"
          style={{ width: `${max ? (value / max) * 100 : 0}%`, backgroundColor: viz.series[0] }}
        />
      </div>
      <span className="text-[12px] text-ink-2 tabular-nums">{value}%</span>
    </div>
  )
}

function Metric({ label, value, tone }) {
  return (
    <div className="rounded-lg border border-line bg-plane px-3 py-2.5">
      <p className="text-[10.5px] tracking-wide text-ink-3">{label}</p>
      <p
        className="mt-1 text-[15px] font-semibold tracking-tight whitespace-nowrap tabular-nums"
        style={{ color: tone ?? undefined }}
      >
        {value}
      </p>
    </div>
  )
}

function TopOffenders({ queries, onAnalyze }) {
  const [selectedId, setSelectedId] = useState(null)
  const selected = queries.find((q) => q.id === selectedId) ?? queries[0]
  const maxLoad = Math.max(...queries.map((q) => q.cpuLoad || 0), 1)

  return (
    <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Card className="overflow-hidden">
        <CardHeader
          title="Top ofensoras"
          subtitle="Ordenadas por tiempo total consumido"
        />
        <ul>
          {queries.map((q) => {
            const active = q.id === selected?.id
            return (
              <li key={q.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(q.id)}
                  aria-current={active ? 'true' : undefined}
                  className={`w-full cursor-pointer border-b border-line px-4 py-3.5 text-left transition-colors duration-150 last:border-0 ${
                    active ? 'bg-elevated' : 'hover:bg-hover'
                  }`}
                >
                  <code className="block truncate font-mono text-[11.5px] text-ink" title={q.pattern}>
                    {q.pattern}
                  </code>
                  <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5">
                    <span className="text-[11px] text-ink-3">{nf.format(q.calls)} llamadas</span>
                    <span className="text-[11px] text-ink-3">
                      media <span className="text-ink-2 tabular-nums">{nf.format(q.avgMs)} ms</span>
                    </span>
                    <span className="text-[11px] text-ink-3">
                      <TailStat q={q} />
                    </span>
                    <span className="ml-auto">
                      <LoadBar value={q.cpuLoad} max={maxLoad} />
                    </span>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      </Card>

      {selected && (
        <Card className="self-start">
          <CardHeader
            title="Detalle de la consulta"
            subtitle={selected.table ? `Tabla ${selected.table}` : 'Desde pg_stat_statements'}
            actions={
              selected.avgMs > 250 ? (
                <StatusPill level="critical" label="Requiere acción" />
              ) : (
                <StatusPill level="good" label="Dentro de rango" />
              )
            }
          />
          <div className="space-y-4 p-5">
            <CodeBlock code={selected.pattern} className="whitespace-pre-wrap" />

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Metric label="Llamadas" value={nf.format(selected.calls)} />
              <Metric
                label="Tiempo medio"
                value={`${nf.format(selected.avgMs)} ms`}
                tone={selected.avgMs > 250 ? viz.status.critical : undefined}
              />
              <Metric
                label={selected.p95Ms != null ? 'p95' : 'Máximo'}
                value={`${nf.format(selected.p95Ms ?? selected.maxMs ?? 0)} ms`}
              />
              <Metric label="Carga" value={`${selected.cpuLoad}%`} />
            </div>

            {selected.plan ? (
              <div>
                <p className="eyebrow mb-1.5 block">Plan de ejecución</p>
                <CodeBlock code={selected.plan} className="whitespace-pre-wrap" />
              </div>
            ) : (
              <p className="text-[11.5px] leading-relaxed text-ink-3">
                El plan no viene en <code className="font-mono text-code">pg_stat_statements</code>:
                exige un <code className="font-mono text-code">EXPLAIN</code> aparte sobre la
                consulta.
              </p>
            )}

            <Button
              variant="primary"
              icon={Sparkles}
              onClick={() => onAnalyze({ kind: 'slow-query', query: selected })}
              className="w-full"
            >
              Optimizar query con IA
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- */

function ResultCard({ entry, onAnalyze }) {
  const v = VERDICT[entry.verdict]
  const pct = Math.round(entry.score * 100)

  return (
    <li className="border-b border-line px-5 py-4 last:border-0">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span
          className="rounded-md px-2 py-1 text-[11px] font-semibold tabular-nums"
          style={{
            color: entry.exact ? viz.status.good : viz.accentText,
            backgroundColor: `${entry.exact ? viz.status.good : viz.accent}1f`,
          }}
        >
          {entry.exact ? 'Coincidencia exacta' : `${pct}% similar`}
        </span>
        <StatusPill level={v.level} label={v.label} icon={v.icon} />
        <span className="ml-auto text-[11px] text-ink-3">
          {nf.format(entry.calls)} llamadas
        </span>
      </div>

      <CodeBlock code={entry.sql} className="whitespace-pre-wrap" />

      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <span className="text-[11px] text-ink-3">
          media{' '}
          <span
            className="tabular-nums"
            style={{ color: entry.avgMs > 250 ? viz.status.critical : viz.status.good }}
          >
            {nf.format(entry.avgMs)} ms
          </span>
        </span>
        <span className="text-[11px] text-ink-3">
          <TailStat q={entry} />
        </span>
        <span className="text-[11px] text-ink-3">
          escanea <span className="text-ink-2 tabular-nums">{nf.format(entry.rowsScanned)}</span>{' '}
          filas
        </span>
      </div>

      {entry.verdict !== 'good' && (
        <Button
          variant="ghost"
          icon={Sparkles}
          className="mt-3"
          onClick={() => onAnalyze({ kind: 'slow-query', query: entry })}
        >
          Analizar con IA
        </Button>
      )}
    </li>
  )
}

function QueryFinder({ queries, onAnalyze }) {
  const [input, setInput] = useState('')

  /* Se busca contra lo que el motor está ejecutando de verdad, no contra un
     catálogo aparte: el corpus es `pg_stat_statements`. */
  const corpus = useMemo(
    () => queries.map((q) => ({ ...q, sql: q.pattern, verdict: verdictOf(q.avgMs) })),
    [queries],
  )
  const results = useMemo(() => findSimilar(input, corpus), [input, corpus])
  const pattern = input.trim() ? normalize(input) : ''

  return (
    <div className="space-y-4">
      <Card accent>
        <CardHeader
          title="Buscar una consulta"
          subtitle="Pega la consulta del desarrollador y busca cómo se comporta en producción"
          actions={
            <Button onClick={() => setInput(EXAMPLE)} disabled={input === EXAMPLE}>
              Usar ejemplo
            </Button>
          }
        />
        <div className="space-y-3 p-5">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            rows={6}
            placeholder="SELECT ..."
            aria-label="Consulta a buscar"
            className="w-full resize-y rounded-lg border border-line bg-plane p-3 font-mono text-[12px] leading-relaxed text-ink placeholder:text-ink-3 transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none"
          />

          {pattern && (
            <div>
              <p className="eyebrow mb-1.5 block">Patrón normalizado · es lo que se compara</p>
              <CodeBlock code={pattern} className="whitespace-pre-wrap" />
              <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
                Se quitan literales, parámetros, comentarios y espaciado. Dos consultas con la
                misma forma coinciden aunque el texto sea distinto.
              </p>
            </div>
          )}
        </div>
      </Card>

      {input.trim() && (
        <Card>
          <CardHeader
            title={
              results.length
                ? `${results.length} consulta${results.length === 1 ? '' : 's'} parecida${results.length === 1 ? '' : 's'}`
                : 'Sin coincidencias'
            }
            subtitle={`Comparado contra ${corpus.length} patrones en ejecución`}
          />
          {results.length ? (
            <ul>
              {results.map((entry) => (
                <ResultCard key={entry.id} entry={entry} onAnalyze={onAnalyze} />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={Search}
              title="Esta consulta no aparece en producción"
              detail="O es nueva, o su forma difiere lo suficiente como para que el motor la trate como otra consulta."
            />
          )}
        </Card>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- */

const TABS = [
  { id: 'top', label: 'Top ofensoras' },
  { id: 'find', label: 'Buscar consulta' },
]

export default function QueryProfiler({ onAnalyze }) {
  const [tab, setTab] = useState('top')
  const resource = useResource(api.slowQueries, { pollMs: 30_000 })
  const queries = resource.data?.queries ?? []

  if (resource.error && !resource.data) {
    return <ErrorState error={resource.error} onRetry={resource.reload} />
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Modo del profiler"
        className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-surface-2 p-1"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-8 cursor-pointer rounded-lg px-3.5 text-[12px] font-medium transition-colors duration-150 ${
              tab === t.id ? 'bg-elevated text-ink' : 'text-ink-3 hover:bg-hover hover:text-ink-2'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {resource.error && <ErrorState error={resource.error} onRetry={resource.reload} compact />}

      {!resource.data ? (
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Card className="overflow-hidden">
            <RowsSkeleton rows={5} />
          </Card>
          <CardSkeleton lines={6} />
        </div>
      ) : queries.length === 0 ? (
        <Card>
          <EmptyState
            icon={Search}
            title="Sin histórico de consultas"
            detail="pg_stat_statements no está instalada o aún no ha acumulado datos. Es la extensión que guarda el agregado por patrón."
          />
        </Card>
      ) : (
        <Refreshing stale={resource.stale}>
          {tab === 'top' ? (
            <TopOffenders queries={queries} onAnalyze={onAnalyze} />
          ) : (
            <QueryFinder queries={queries} onAnalyze={onAnalyze} />
          )}
        </Refreshing>
      )}
    </div>
  )
}
