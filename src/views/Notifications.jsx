import { useEffect, useRef, useState } from 'react'
import {
  BellRing,
  CircleCheck,
  CircleSlash,
  Info,
  Mail,
  MessageSquare,
  Send,
  Smartphone,
  TriangleAlert,
  Webhook,
  XCircle,
} from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  Field,
  SecretField,
  StatusPill,
  Toggle,
  inputClass,
} from '../components/ui.jsx'
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  SaveState,
} from '../components/states.jsx'
import {
  CHANNELS,
  DEFAULT_WEBHOOK_TEMPLATE,
  SEVERITIES,
  SOURCES,
} from '../lib/notificationChannels.js'
import { api } from '../lib/api.js'
import { useAutosave } from '../hooks/useAutosave.js'
import { useResource } from '../hooks/useResource.js'
import { horaLocal } from '../lib/time.js'
import { viz } from '../lib/theme.js'

const ICONS = {
  mail: Mail,
  chat: MessageSquare,
  send: Send,
  phone: Smartphone,
  webhook: Webhook,
}

const DELIVERY_META = {
  sent: { level: 'good', label: 'Entregada', icon: CircleCheck },
  grouped: { level: 'warning', label: 'Agrupada', icon: CircleSlash },
  failed: { level: 'critical', label: 'Fallida', icon: XCircle },
}

const EMPTY_CHANNEL = { enabled: false, values: {}, secrets: {} }

/* ---------------------------------------------------------------- */
/* Configuración de un canal                                          */
/* ---------------------------------------------------------------- */

function ChannelForm({ channel, state, saveStatus, saveError, onChange, onSecret, onTest }) {
  const [test, setTest] = useState(null)

  const setValue = (key, value) =>
    onChange({ ...state, values: { ...state.values, [key]: value } })

  const runTest = async () => {
    setTest({ status: 'running' })
    const res = await onTest()
    setTest({
      status: res.ok ? 'ok' : 'error',
      at: new Date().toTimeString().slice(0, 5),
      /* El detalle viene del canal real: el 535 de un SMTP o el 401 de un
         webhook dicen qué arreglar; «falló» no dice nada. */
      message: res.ok
        ? `Mensaje entregado en ${res.ms} ms.`
        : res.detail || 'El canal rechazó el envío.',
    })
  }

  return (
    <Card className="self-start">
      <CardHeader
        title={channel.name}
        subtitle={channel.blurb}
        actions={
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] text-ink-3">{state.enabled ? 'Activo' : 'Apagado'}</span>
            <Toggle
              checked={state.enabled}
              onChange={(v) => onChange({ ...state, enabled: v }, { now: true })}
              label={`Activar ${channel.name}`}
            />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        {channel.fields.map((f) => {
          const span = f.width === 'full' ? 'sm:col-span-2' : ''

          if (f.secret) {
            return (
              <div key={f.key} className={span}>
                <SecretField
                  label={f.label}
                  hint={f.hint}
                  configured={Boolean(state.secrets[f.key])}
                  onSave={(value) => onSecret(f.key, value)}
                  onClear={() => onSecret(f.key, null)}
                />
              </div>
            )
          }

          if (f.type === 'select') {
            return (
              <div key={f.key} className={span}>
                <Field label={f.label} hint={f.hint} htmlFor={`f-${channel.id}-${f.key}`}>
                  <select
                    id={`f-${channel.id}-${f.key}`}
                    className={`${inputClass} cursor-pointer`}
                    value={state.values[f.key] ?? f.options[0].value}
                    onChange={(e) => setValue(f.key, e.target.value)}
                  >
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )
          }

          if (f.type === 'textarea') {
            return (
              <div key={f.key} className={span}>
                <Field label={f.label} hint={f.hint} htmlFor={`f-${channel.id}-${f.key}`}>
                  <textarea
                    id={`f-${channel.id}-${f.key}`}
                    rows={8}
                    spellCheck={false}
                    value={state.values[f.key] ?? DEFAULT_WEBHOOK_TEMPLATE}
                    onChange={(e) => setValue(f.key, e.target.value)}
                    className="w-full resize-y rounded-lg border border-line bg-plane p-3 font-mono text-[11.5px] leading-relaxed text-ink transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none"
                  />
                </Field>
              </div>
            )
          }

          return (
            <div key={f.key} className={span}>
              <Field label={f.label} hint={f.hint} htmlFor={`f-${channel.id}-${f.key}`}>
                <input
                  id={`f-${channel.id}-${f.key}`}
                  type={f.type ?? 'text'}
                  className={inputClass}
                  placeholder={f.placeholder}
                  value={state.values[f.key] ?? ''}
                  onChange={(e) => setValue(f.key, e.target.value)}
                />
              </Field>
            </div>
          )
        })}
      </div>

      {/* Notas del canal */}
      <div className="border-t border-line px-5 py-4">
        <h4 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">
          <Info size={12} aria-hidden="true" />
          A tener en cuenta
        </h4>
        <ul className="space-y-1.5">
          {channel.notes.map((n, i) => (
            <li key={i} className="flex gap-2.5 text-[12px] leading-relaxed text-ink-2">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
              {n}
            </li>
          ))}
        </ul>
      </div>

      {/* Prueba */}
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <Button
          variant="primary"
          icon={Send}
          onClick={runTest}
          disabled={test?.status === 'running'}
        >
          {test?.status === 'running' ? 'Enviando…' : 'Enviar prueba'}
        </Button>

        {test?.status === 'ok' && (
          <span
            className="flex items-center gap-1.5 text-[12px]"
            style={{ color: viz.status.good }}
            role="status"
          >
            <CircleCheck size={13} aria-hidden="true" />
            {test.message} ({test.at})
          </span>
        )}
        {test?.status === 'error' && (
          <span
            className="flex min-w-0 items-start gap-1.5 text-[12px]"
            style={{ color: viz.status.critical }}
            role="alert"
          >
            <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{test.message}</span>
          </span>
        )}

        <span className="ml-auto">
          <SaveState status={saveStatus} error={saveError} />
        </span>
      </div>
    </Card>
  )
}

/* ---------------------------------------------------------------- */

export default function Notifications() {
  /* La configuración NO se sondea: sobrescribir un formulario que alguien
     está rellenando, cada diez segundos, es la peor forma de perder datos. */
  const cfg = useResource(api.notifications)
  const del = useResource(api.deliveries, { pollMs: 15_000 })

  const [draft, setDraft] = useState(null)
  const [selected, setSelected] = useState('smtp')
  const seeded = useRef(false)

  useEffect(() => {
    if (cfg.data && !seeded.current) {
      seeded.current = true
      setDraft(cfg.data)
    }
  }, [cfg.data])

  const channelSave = useAutosave(({ id, patch }) => api.saveChannel(id, patch))
  const rulesSave = useAutosave(api.saveRules)
  const noiseSave = useAutosave(api.saveNoise)

  if (cfg.loading || (!draft && !cfg.error)) {
    return (
      <div className="space-y-4">
        <CardSkeleton height={74} />
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[320px_minmax(0,1fr)]">
          <CardSkeleton height={280} />
          <CardSkeleton height={420} />
        </div>
      </div>
    )
  }

  if (cfg.error && !draft) return <ErrorState error={cfg.error} onRetry={cfg.reload} />
  if (!draft) return null

  const channels = draft.channels ?? {}
  const rules = draft.rules ?? {}
  const noise = draft.noise ?? {}

  const channel = CHANNELS.find((c) => c.id === selected) ?? CHANNELS[0]
  const channelState = channels[channel.id] ?? EMPTY_CHANNEL
  const activeCount = CHANNELS.filter((c) => (channels[c.id] ?? EMPTY_CHANNEL).enabled).length

  const deliveries = del.data?.deliveries ?? []
  const failed = deliveries.filter((d) => d.status === 'failed').length

  /* Al backend se le manda SIEMPRE el objeto `values` completo: el guardado
     va con retardo y, si se enviara solo el último campo tocado, un cambio
     rápido entre dos campos perdería el primero. */
  const updateChannel = (id, next, { now = false } = {}) => {
    setDraft((d) => ({ ...d, channels: { ...d.channels, [id]: next } }))
    const patch = { enabled: next.enabled, values: next.values }
    if (now) channelSave.pushNow({ id, patch })
    else channelSave.push({ id, patch })
  }

  /* Un secreto viaja una sola vez y en claro hacia el backend, que lo guarda
     y nunca lo devuelve. `null` lo borra. Aquí solo se refleja si existe. */
  const setSecret = (id, key, value) => {
    setDraft((d) => {
      const secrets = { ...(d.channels[id]?.secrets ?? {}) }
      if (value === null) delete secrets[key]
      else secrets[key] = true
      return { ...d, channels: { ...d.channels, [id]: { ...d.channels[id], secrets } } }
    })
    channelSave.pushNow({ id, patch: { secrets: { [key]: value } } })
  }

  const updateRules = (next) => {
    setDraft((d) => ({ ...d, rules: next }))
    rulesSave.pushNow(next)
  }

  const updateNoise = (next, { now = false } = {}) => {
    setDraft((d) => ({ ...d, noise: next }))
    if (now) noiseSave.pushNow(next)
    else noiseSave.push(next)
  }

  const toggleRuleChannel = (sourceId, channelId) => {
    const current = rules[sourceId]?.channels ?? []
    const next = current.includes(channelId)
      ? current.filter((c) => c !== channelId)
      : [...current, channelId]
    updateRules({ ...rules, [sourceId]: { ...rules[sourceId], channels: next } })
  }

  return (
    <div className="space-y-4">
      {/* Resumen */}
      <Card accent={failed > 0} className="flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
            <BellRing size={17} aria-hidden="true" />
          </span>
          <div className="leading-tight">
            <p className="text-[13px] font-semibold text-ink">
              {activeCount} de {CHANNELS.length} canales activos
            </p>
            <p className="text-[11.5px] text-ink-3">
              Las credenciales se guardan en el backend, nunca en el navegador
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-6">
          <div className="leading-tight">
            <p className="text-[10.5px] tracking-wide text-ink-3">Entregas recientes</p>
            <p className="text-[18px] font-semibold text-ink tabular-nums">
              {deliveries.length}
            </p>
          </div>
          <div className="leading-tight">
            <p className="text-[10.5px] tracking-wide text-ink-3">Fallidas</p>
            <p
              className="text-[18px] font-semibold tabular-nums"
              style={{ color: failed ? viz.status.critical : 'var(--color-ink)' }}
            >
              {failed}
            </p>
          </div>
        </div>
      </Card>

      {/* Canales: lista + detalle */}
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[320px_minmax(0,1fr)]">
        <Card className="self-start overflow-hidden">
          <CardHeader title="Canales" subtitle="Por dónde salen las alertas" />
          <ul>
            {CHANNELS.map((c) => {
              const Icon = ICONS[c.icon]
              const st = channels[c.id] ?? EMPTY_CHANNEL
              const active = c.id === selected
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.id)}
                    aria-current={active ? 'true' : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3 border-b border-line px-4 py-3 text-left transition-colors duration-150 last:border-0 ${
                      active ? 'bg-elevated' : 'hover:bg-hover'
                    }`}
                  >
                    <Icon
                      size={15}
                      className={st.enabled ? 'text-accent-text' : 'text-ink-3'}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-ink">{c.name}</span>
                      <span className="block text-[11px] text-ink-3">
                        {st.enabled ? 'Activo' : 'Apagado'}
                      </span>
                    </span>
                    <span
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: st.enabled ? viz.status.good : viz.inkMuted }}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </Card>

        <ChannelForm
          key={channel.id}
          channel={channel}
          state={channelState}
          saveStatus={channelSave.status}
          saveError={channelSave.error}
          onChange={(next, opts) => updateChannel(channel.id, next, opts)}
          onSecret={(key, value) => setSecret(channel.id, key, value)}
          onTest={async () => {
            const res = await api.testChannel(channel.id).catch((err) => ({
              ok: false,
              ms: 0,
              detail: err.message,
            }))
            await del.reload()
            return res
          }}
        />
      </div>

      {/* Reglas */}
      <Card>
        <CardHeader
          title="Reglas de disparo"
          subtitle="Qué fuente avisa por qué canal, y desde qué severidad"
          actions={<SaveState status={rulesSave.status} error={rulesSave.error} />}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line">
                <th
                  scope="col"
                  className="px-5 py-2.5 text-[11px] font-medium tracking-wider text-ink-3 uppercase"
                >
                  Fuente
                </th>
                <th
                  scope="col"
                  className="px-5 py-2.5 text-[11px] font-medium tracking-wider text-ink-3 uppercase"
                >
                  Notificar desde
                </th>
                {CHANNELS.map((c) => (
                  <th
                    key={c.id}
                    scope="col"
                    className="px-3 py-2.5 text-center text-[11px] font-medium tracking-wider uppercase"
                  >
                    <span
                      className={
                        (channels[c.id] ?? EMPTY_CHANNEL).enabled ? 'text-ink-3' : 'text-line-2'
                      }
                    >
                      {c.name.replace(' (SMTP)', '')}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SOURCES.map((s) => {
                const rule = rules[s.id] ?? { severity: 'off', channels: [] }
                const off = rule.severity === 'off'
                return (
                  <tr key={s.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3">
                      <p className="text-[12.5px] text-ink">{s.label}</p>
                      <p className="text-[11px] text-ink-3">{s.agent}</p>
                    </td>
                    <td className="px-5 py-3">
                      <select
                        aria-label={`Severidad mínima para ${s.label}`}
                        className={`${inputClass} w-44 cursor-pointer`}
                        value={rule.severity}
                        onChange={(e) =>
                          updateRules({
                            ...rules,
                            [s.id]: { ...rule, severity: e.target.value },
                          })
                        }
                      >
                        {SEVERITIES.map((sev) => (
                          <option key={sev.value} value={sev.value}>
                            {sev.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    {CHANNELS.map((c) => {
                      const enabled = (channels[c.id] ?? EMPTY_CHANNEL).enabled
                      const checked = (rule.channels ?? []).includes(c.id)
                      return (
                        <td key={c.id} className="px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            className="size-4 cursor-pointer accent-[#5e6ad2] disabled:cursor-not-allowed disabled:opacity-30"
                            checked={checked && enabled && !off}
                            disabled={!enabled || off}
                            onChange={() => toggleRuleChannel(s.id, c.id)}
                            aria-label={`${s.label} por ${c.name}`}
                            title={
                              !enabled
                                ? `${c.name} está apagado`
                                : off
                                  ? 'Esta fuente no notifica'
                                  : undefined
                            }
                          />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-[11.5px] text-ink-3">
          Las casillas de un canal apagado quedan deshabilitadas: la regla se conserva y
          vuelve a aplicar en cuanto lo enciendas.
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
        {/* Antirruido */}
        <Card className="self-start">
          <CardHeader
            title="Control de ruido"
            subtitle="Una alerta que llega 40 veces deja de leerse"
            actions={<SaveState status={noiseSave.status} error={noiseSave.error} />}
          />
          <div className="space-y-5 p-5">
            <Field
              label={`Agrupar alertas de la misma fuente · ${noise.groupWindowMin} min`}
              htmlFor="n-group"
              hint="Dentro de la ventana se registra una sola vez que el problema sigue activo."
            >
              <input
                id="n-group"
                type="range"
                min={0}
                max={60}
                step={5}
                value={noise.groupWindowMin ?? 10}
                onChange={(e) =>
                  updateNoise({ ...noise, groupWindowMin: Number(e.target.value) })
                }
                className="w-full cursor-pointer accent-[#5e6ad2]"
              />
            </Field>

            <Field
              label={`Silencio tras notificar · ${noise.cooldownMin} min`}
              htmlFor="n-cooldown"
              hint="Si el problema sigue, no se repite el aviso hasta pasado este tiempo."
            >
              <input
                id="n-cooldown"
                type="range"
                min={0}
                max={120}
                step={5}
                value={noise.cooldownMin ?? 30}
                onChange={(e) => updateNoise({ ...noise, cooldownMin: Number(e.target.value) })}
                className="w-full cursor-pointer accent-[#5e6ad2]"
              />
            </Field>

            <Field
              label={`Escalar si nadie responde · ${noise.escalateAfterMin} min`}
              htmlFor="n-escalate"
              hint="Pasado ese tiempo sin que se reconozca la alerta crítica, se envía también por SMS."
            >
              <input
                id="n-escalate"
                type="range"
                min={5}
                max={60}
                step={5}
                value={noise.escalateAfterMin ?? 15}
                onChange={(e) =>
                  updateNoise({ ...noise, escalateAfterMin: Number(e.target.value) })
                }
                className="w-full cursor-pointer accent-[#5e6ad2]"
              />
            </Field>

            <div className="flex items-start gap-3 rounded-lg border border-line bg-plane px-3 py-3">
              <Toggle
                checked={Boolean(noise.quietHours)}
                onChange={(v) => updateNoise({ ...noise, quietHours: v }, { now: true })}
                label="Horario de silencio"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] text-ink">Horario de silencio</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-3">
                  Entre {noise.quietFrom} y {noise.quietTo} solo se notifica lo crítico.
                  El resto espera a la mañana.
                </p>
              </div>
            </div>
          </div>
        </Card>

        {/* Entregas */}
        <Card className="self-start">
          <CardHeader
            title="Entregas recientes"
            subtitle="Qué salió, por dónde y qué pasó"
            actions={
              failed > 0 ? (
                <StatusPill
                  level="critical"
                  label={`${failed} fallida${failed === 1 ? '' : 's'}`}
                  icon={XCircle}
                />
              ) : (
                <StatusPill level="good" label="Todo entregado" />
              )
            }
          />
          {del.error && !del.data ? (
            <div className="p-5">
              <ErrorState error={del.error} onRetry={del.reload} compact />
            </div>
          ) : deliveries.length === 0 ? (
            <EmptyState
              title="Todavía no ha salido ninguna notificación"
              detail="Aquí aparece cada envío con su canal, su destino y el tiempo que tardó. Usa «Enviar prueba» en un canal para ver la primera."
              icon={Send}
            />
          ) : (
            <ul>
              {deliveries.map((d) => {
                const meta = DELIVERY_META[d.status] ?? DELIVERY_META.grouped
                const ch = CHANNELS.find((c) => c.id === d.channel)
                const Icon = ICONS[ch?.icon] ?? Send
                return (
                  <li
                    key={d.id}
                    className="row-in flex gap-3 border-b border-line px-5 py-3 last:border-0"
                  >
                    <span className="mt-0.5 font-mono text-[11px] text-ink-3 tabular-nums">
                      {horaLocal(d.at)}
                    </span>
                    <Icon size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <p className="text-[12.5px] text-ink">{d.title}</p>
                        <StatusPill level={meta.level} label={meta.label} icon={meta.icon} />
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-ink-3">{d.target}</p>
                      {d.note && (
                        <p className="mt-1 text-[11.5px] leading-relaxed break-words text-ink-3">
                          {d.note}
                        </p>
                      )}
                    </div>
                    {d.ms > 0 && (
                      <span className="shrink-0 font-mono text-[11px] text-ink-3 tabular-nums">
                        {d.ms} ms
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
