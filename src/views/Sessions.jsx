import { useState } from 'react'
import {
  Activity,
  Ban,
  CircleOff,
  CirclePause,
  Lock,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Field,
  IconButton,
  Modal,
  StatusPill,
} from '../components/ui.jsx'
import { EmptyState, ErrorState, Refreshing, RowsSkeleton } from '../components/states.jsx'
import { viz } from '../lib/theme.js'

const STATE_META = {
  Active: { level: 'good', label: 'Active', icon: Activity },
  Idle: { level: 'warning', label: 'Idle', icon: CirclePause },
  Locked: { level: 'critical', label: 'Locked', icon: Lock },
  Terminated: { level: 'serious', label: 'Terminated', icon: CircleOff },
}

const FILTERS = ['Todas', 'Active', 'Idle', 'Locked']

/* Fondos opacos: la columna de acciones va adherida y no puede ser translúcida. */
const ROW_BG = '#0e0e11'
const ROW_BG_LOCKED = '#201215'
const ROW_BG_DEAD = '#0b0b0e'

function formatDuration(seconds) {
  if (seconds == null) return '—'
  if (seconds < 60) return `${seconds} s`
  const m = Math.floor(seconds / 60)
  return `${m} m ${String(seconds % 60).padStart(2, '0')} s`
}

/* ---------------------------------------------------------------- */
/* Confirmación de cierre                                             */
/* ---------------------------------------------------------------- */

function KillDialog({ session, blocked, onCancel, onConfirm, onShowAccess }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await onConfirm(reason.trim())
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <Modal
      size="md"
      icon={TriangleAlert}
      iconColor={viz.status.critical}
      title={`Cerrar la sesión ${session.label ?? 'PID'} ${session.pid}`}
      subtitle="La transacción en curso hará rollback. No se puede deshacer."
      onClose={busy ? () => {} : onCancel}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            Cancelar
          </Button>
          <Button variant="danger" icon={Ban} onClick={submit} disabled={busy || !reason.trim()}>
            {busy ? 'Cerrando…' : 'Cerrar sesión'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 px-5 py-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[12px]">
          <dt className="text-ink-3">Usuario</dt>
          <dd className="text-ink">
            {session.user} <span className="font-mono text-ink-3">@{session.host}</span>
          </dd>
          <dt className="text-ink-3">Base de datos</dt>
          <dd className="font-mono text-ink">{session.db}</dd>
          <dt className="text-ink-3">En ejecución</dt>
          <dd className="text-ink tabular-nums">{formatDuration(session.duration)}</dd>
        </dl>

        {blocked.length > 0 && (
          <div
            className="rounded-lg border px-3 py-2.5 text-[12px] leading-relaxed"
            style={{
              color: viz.status.good,
              borderColor: `${viz.status.good}40`,
              backgroundColor: `${viz.status.good}12`,
            }}
          >
            Esta sesión está bloqueando a {blocked.join(', ')}.
            Cerrarla libera la cola — es la correcta a terminar.
          </div>
        )}

        <div>
          <p className="eyebrow mb-1.5 block">Consulta en curso</p>
          <CodeBlock code={session.query} className="whitespace-pre-wrap" />
        </div>

        {/* El backend lo exige: una acción destructiva sin motivo registrado
            no sirve de nada cuando alguien la revise después. */}
        <Field
          label="Motivo"
          htmlFor="kill-reason"
          hint="Queda en la auditoría junto a la sesión y la hora. Obligatorio."
        >
          <textarea
            id="kill-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Transacción huérfana bloqueando la cola de checkout"
            className="w-full resize-y rounded-lg border border-line bg-plane p-3 text-[12px] leading-relaxed text-ink placeholder:text-ink-3 transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none"
          />
        </Field>

        {error && <ErrorState error={error} compact />}

        <p className="text-[11.5px] leading-relaxed text-ink-3">
          Requiere el permiso <code className="font-mono text-code">pg_signal_backend</code>.{' '}
          <button
            type="button"
            onClick={onShowAccess}
            className="cursor-pointer text-accent-text underline underline-offset-2 hover:text-ink"
          >
            Ver requisitos de acceso
          </button>
        </p>
      </div>
    </Modal>
  )
}

/* ---------------------------------------------------------------- */

export default function Sessions({ resource, canKill, onKill, onAnalyze, onShowAccess }) {
  const [filter, setFilter] = useState('Todas')
  const [pendingKill, setPendingKill] = useState(null)

  const sessions = resource.data?.sessions ?? []
  const lockedCount = resource.data?.locked ?? 0
  const rows = filter === 'Todas' ? sessions : sessions.filter((s) => s.state === filter)

  if (resource.error && !resource.data) {
    return <ErrorState error={resource.error} onRetry={resource.reload} />
  }

  /* Las sesiones se cruzan por `id`, no por el número que se enseña: en
     RAC dos nodos pueden tener el mismo SID. */
  const porId = new Map(sessions.map((s) => [s.id, s]))
  const comoSeLlama = (id) => {
    const s = porId.get(id)
    if (!s) return id
    return `${s.label ?? 'PID'} ${s.pid}${s.instance != null ? `·n${s.instance}` : ''}`
  }

  const analyzeLock = (session) =>
    onAnalyze({
      kind: 'deadlock',
      session,
      blocker: porId.get(session.waitFor),
    })

  return (
    <>
      {resource.error && (
        <div className="mb-4">
          <ErrorState error={resource.error} onRetry={resource.reload} compact />
        </div>
      )}

      <Card>
        <CardHeader
          title="Matriz de sesiones"
          subtitle={
            !resource.data
              ? 'Cargando…'
              : `${sessions.length} sesiones · ${lockedCount} bloqueada${lockedCount === 1 ? '' : 's'}`
          }
          actions={
            <div
              role="group"
              aria-label="Filtrar por estado"
              className="flex items-center gap-0.5 rounded-lg border border-line bg-plane p-0.5"
            >
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={`min-h-7 cursor-pointer rounded-md px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                    filter === f
                      ? 'bg-elevated text-ink'
                      : 'text-ink-3 hover:bg-hover hover:text-ink-2'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          }
        />

        {!resource.data ? (
          <RowsSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              sessions.length === 0
                ? 'No hay sesiones abiertas'
                : `Ninguna sesión en estado «${filter}»`
            }
            detail={
              sessions.length === 0
                ? 'La base no tiene conexiones de cliente en este momento.'
                : undefined
            }
          />
        ) : (
          <Refreshing stale={resource.stale}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line">
                    {['Sesión', 'Usuario', 'Estado', 'Duración', 'Query actual', 'Acciones'].map(
                      (h, i) => (
                        <th
                          key={h}
                          scope="col"
                          className={`px-4 py-2.5 text-[11px] font-medium tracking-wider text-ink-3 uppercase ${
                            i === 5 ? 'sticky right-0 bg-surface-2 text-right' : ''
                          }`}
                        >
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const meta = STATE_META[s.state] ?? STATE_META.Active
                    const isLocked = s.state === 'Locked'
                    const isDead = s.state === 'Terminated'
                    const bg = isDead ? ROW_BG_DEAD : isLocked ? ROW_BG_LOCKED : ROW_BG

                    return (
                      <tr
                        key={s.id}
                        className={`border-b border-line last:border-0 ${isDead ? 'opacity-45' : ''}`}
                        style={{ backgroundColor: bg }}
                      >
                        <td className="px-4 py-3 font-mono text-[12px] text-ink tabular-nums">
                          {s.pid}
                          {/* El nodo solo aparece en RAC: en una instancia
                              única sería ruido en todas las filas. */}
                          {s.instance != null && (
                            <span className="ml-1.5 rounded border border-line px-1 py-0.5 font-sans text-[10px] text-ink-3">
                              nodo {s.instance}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-[12.5px] text-ink">{s.user}</p>
                          <p className="font-mono text-[11px] text-ink-3">{s.host}</p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill level={meta.level} label={meta.label} icon={meta.icon} />
                          {isLocked && s.waitFor && (
                            <p className="mt-1 text-[11px]" style={{ color: viz.status.critical }}>
                              esperando a {comoSeLlama(s.waitFor)}
                            </p>
                          )}
                          {s.justFreed && (
                            <p className="mt-1 text-[11px]" style={{ color: viz.status.good }}>
                              liberada
                            </p>
                          )}
                          {s.blocks && !isDead && (
                            <p className="mt-1 text-[11px]" style={{ color: viz.status.warning }}>
                              bloquea a {s.blocks.map(comoSeLlama).join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[12px] text-ink-2 tabular-nums whitespace-nowrap">
                          {formatDuration(s.duration)}
                        </td>
                        <td className="max-w-md px-4 py-3">
                          <code
                            className="block truncate font-mono text-[11.5px] text-ink-2"
                            title={s.query}
                          >
                            {s.query}
                          </code>
                        </td>
                        <td className="sticky right-0 px-4 py-3" style={{ backgroundColor: bg }}>
                          <div className="flex items-center justify-end gap-1">
                            {isLocked && (
                              <Button
                                variant="primary"
                                icon={Sparkles}
                                onClick={() => analyzeLock(s)}
                                className="whitespace-nowrap"
                              >
                                Analizar bloqueo con IA
                              </Button>
                            )}
                            {!isDead && (
                              <IconButton
                                icon={Ban}
                                label={
                                  canKill
                                    ? `Cerrar la sesión ${s.label ?? 'PID'} ${s.pid}`
                                    : 'Cerrar sesiones está deshabilitado en el backend'
                                }
                                disabled={!canKill}
                                onClick={() => setPendingKill(s)}
                                className={
                                  canKill
                                    ? 'hover:bg-[#d03b3b]/15 hover:text-[#ec8e8e]'
                                    : 'cursor-not-allowed opacity-35'
                                }
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Refreshing>
        )}

        {!canKill && sessions.length > 0 && (
          <p className="border-t border-line px-5 py-3 text-[11.5px] text-ink-3">
            Cerrar sesiones está deshabilitado en el backend. Se habilita arrancándolo con{' '}
            <code className="font-mono text-code">ALLOW_KILL_SESSION=true</code>.
          </p>
        )}
      </Card>

      {pendingKill && (
        <KillDialog
          session={pendingKill}
          blocked={sessions
            .filter((s) => s.waitFor === pendingKill.id)
            .map((s) => comoSeLlama(s.id))}
          onCancel={() => setPendingKill(null)}
          onShowAccess={() => {
            setPendingKill(null)
            onShowAccess?.()
          }}
          onConfirm={async (reason) => {
            await onKill(pendingKill.id, reason)
            setPendingKill(null)
          }}
        />
      )}
    </>
  )
}
