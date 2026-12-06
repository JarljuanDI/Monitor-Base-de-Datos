import {
  ArrowRight,
  BellRing,
  HeartPulse,
  Info,
  KeyRound,
  ShieldAlert,
  Users,
} from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  Field,
  StatusPill,
  inputClass,
} from '../components/ui.jsx'
import { CardSkeleton, ErrorState, SaveState } from '../components/states.jsx'
import { connections } from '../data/mockData.js'
import { ROLE_LABEL, motivoBloqueo, puedeConfigurar } from '../lib/roles.js'
import { THRESHOLD_FIELDS } from '../lib/thresholds.js'
import { viz } from '../lib/theme.js'

const ENGINE_OPTIONS = [
  { value: 'postgres', label: 'PostgreSQL 16' },
  { value: 'oracle', label: 'Oracle 19c' },
  { value: 'mysql', label: 'MySQL 8' },
  { value: 'sqlserver', label: 'SQL Server 2022' },
]

/** Una fila de «esto está así y no se toca desde aquí». */
function ConfigRow({ label, value, level, mono = false }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2.5">
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd
        className={`ml-auto text-right text-[12.5px] ${mono ? 'font-mono' : ''}`}
        style={{ color: level ? viz.status[level] : 'var(--color-ink)' }}
      >
        {value}
      </dd>
    </div>
  )
}

export default function Settings({
  connection = connections[0],
  thresholds,
  onThresholdsChange,
  thresholdsSave,
  onShowAccess,
  onNavigate,
  backend,
  user,
}) {
  const configura = puedeConfigurar(user)
  const bloqueo = configura ? undefined : motivoBloqueo(user, 'admin')

  const setThreshold = (key, value) =>
    onThresholdsChange({ ...thresholds, [key]: value })

  return (
    <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
      <Card className="self-start">
        <CardHeader title="Conexión" subtitle="Instancia monitoreada" />
        <div className="space-y-4 p-5">
          <Field label="Nombre" htmlFor="cfg-name">
            <input id="cfg-name" className={inputClass} defaultValue={connection.name} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Host" htmlFor="cfg-host">
              <input id="cfg-host" className={inputClass} defaultValue={connection.host} />
            </Field>
            <Field label="Motor" htmlFor="cfg-engine">
              <select
                id="cfg-engine"
                className={`${inputClass} cursor-pointer`}
                value={connection.engine}
                readOnly
                onChange={() => {}}
              >
                {ENGINE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field
            label="Intervalo de muestreo"
            htmlFor="cfg-interval"
            hint="Cada cuánto se consultan las vistas de estadísticas del motor."
          >
            <select id="cfg-interval" className={`${inputClass} cursor-pointer`} defaultValue="15">
              <option value="5">5 segundos</option>
              <option value="15">15 segundos</option>
              <option value="60">1 minuto</option>
            </select>
          </Field>
          <div className="flex gap-2">
            <Button variant="ghost">Probar conexión</Button>
            <Button variant="ghost" icon={KeyRound} onClick={onShowAccess}>
              Permisos necesarios
            </Button>
          </div>
        </div>
      </Card>

      <Card className="self-start">
        <CardHeader
          title="Motor de diagnóstico IA"
          subtitle="Lo que el backend tiene configurado ahora mismo"
          actions={
            backend?.data ? (
              <StatusPill
                level={backend.data.ai.configured ? 'good' : 'warning'}
                label={backend.data.ai.configured ? 'Conectado' : 'Modo demo'}
              />
            ) : null
          }
        />
        <div className="space-y-4 p-5">
          <div
            className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5"
            style={{
              borderColor: `${viz.status.warning}33`,
              backgroundColor: `${viz.status.warning}0f`,
            }}
          >
            <ShieldAlert
              size={15}
              className="mt-0.5 shrink-0"
              style={{ color: viz.status.warning }}
              aria-hidden="true"
            />
            <p className="text-[11.5px] leading-relaxed text-ink-2">
              Esto no se edita desde aquí a propósito. Son variables de entorno del
              backend: la API key y las credenciales de la base nunca llegan al
              navegador, así que tampoco pueden cambiarse desde él.
            </p>
          </div>

          {backend?.loading && <CardSkeleton height={150} />}
          {backend?.error && !backend.data && (
            <ErrorState error={backend.error} onRetry={backend.reload} compact />
          )}

          {backend?.data && (
            <dl className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              <ConfigRow label="Modelo" value={backend.data.ai.model} mono />
              <ConfigRow
                label="Proveedor"
                value={
                  backend.data.ai.configured
                    ? backend.data.ai.provider
                    : 'Sin API key · respuestas simuladas'
                }
              />
              <ConfigRow
                label="Origen de los datos"
                value={
                  backend.data.driver === 'mock'
                    ? 'Datos simulados (sin DATABASE_URL)'
                    : `Base real · driver ${backend.data.driver}`
                }
              />
              <ConfigRow
                label="Tapar literales antes de enviar"
                value={backend.data.privacy.redact ? 'Activado' : 'DESACTIVADO'}
                level={backend.data.privacy.redact ? 'good' : 'critical'}
              />
              <ConfigRow
                label="Cerrar sesiones"
                value={backend.data.permissions.killSession ? 'Permitido' : 'Bloqueado'}
                level={backend.data.permissions.killSession ? 'warning' : 'good'}
              />
              <ConfigRow
                label="Ejecutar scripts del modelo"
                value={backend.data.permissions.executeScript ? 'Permitido' : 'Bloqueado'}
                level={backend.data.permissions.executeScript ? 'critical' : 'good'}
              />
            </dl>
          )}
        </div>
      </Card>

      {/* El latido: la única alerta que Sentinel no puede darse a sí mismo,
          así que conviene que se vea si está puesta o no. */}
      {backend?.data && (
        <Card
          className="self-start 2xl:col-span-2"
          accent={!backend.data.heartbeat?.configured}
        >
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <HeartPulse size={14} className="text-accent-text" aria-hidden="true" />
                Vigilancia externa
              </span>
            }
            subtitle="Quién avisa si Sentinel es lo que se cae"
            actions={
              <StatusPill
                level={backend.data.heartbeat?.configured ? 'good' : 'critical'}
                label={
                  backend.data.heartbeat?.configured
                    ? `Latiendo cada ${backend.data.heartbeat.everySeconds} s`
                    : 'Sin configurar'
                }
              />
            }
          />
          <p className="px-5 py-4 text-[12.5px] leading-relaxed text-ink-2">
            {backend.data.heartbeat?.configured ? (
              <>
                El backend llama a un servicio externo cada{' '}
                {backend.data.heartbeat.everySeconds} segundos. Si deja de llamar —porque
                se cayó, se colgó o se apagó el servidor— es ese servicio quien avisa.
                Sentinel no puede avisar de su propia muerte, así que ese aviso tiene que
                venir de fuera.
              </>
            ) : (
              <>
                <strong className="font-medium text-ink">
                  Si Sentinel se cae, nadie se va a enterar.
                </strong>{' '}
                Deja de avisar, y la ausencia de alertas se parece muchísimo a que todo va
                bien: se puede pasar un fin de semana tranquilo mientras la base arde.
                Define <code className="font-mono text-[11.5px] text-ink-3">HEARTBEAT_URL</code>{' '}
                apuntando a Healthchecks.io, Cronitor o uno propio, y reinicia el backend.
              </>
            )}
          </p>
        </Card>
      )}

      <Card className="self-start 2xl:col-span-2">
        <CardHeader
          title="Umbrales de alerta"
          subtitle="Cuándo una métrica pasa a estado degradado"
        />
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 p-5 sm:grid-cols-2 xl:grid-cols-3">
          {THRESHOLD_FIELDS.map((t) => (
            <div key={t.key}>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <label htmlFor={`th-${t.key}`} className="text-xs font-medium text-ink-2">
                  {t.label}
                </label>
                <span className="shrink-0 text-[13px] font-semibold text-ink tabular-nums">
                  {thresholds[t.key]}
                  {t.unit}
                </span>
              </div>
              <input
                id={`th-${t.key}`}
                type="range"
                min={t.min}
                max={t.max}
                value={thresholds[t.key]}
                disabled={!configura}
                title={bloqueo}
                onChange={(e) => setThreshold(t.key, Number(e.target.value))}
                className="w-full accent-[#5e6ad2] disabled:cursor-not-allowed disabled:opacity-50 enabled:cursor-pointer"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">{t.hint}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <Info size={13} className="shrink-0 text-ink-3" aria-hidden="true" />
          <p className="flex-1 text-[11.5px] text-ink-3">
            {configura
              ? 'Se guardan en el backend: son los mismos umbrales que usan los agentes para decidir qué es un hallazgo, no solo colores de esta pantalla.'
              : `Deciden qué es un hallazgo para los agentes, así que solo los cambia un administrador. Tu rol es ${ROLE_LABEL[user?.role] ?? '—'}.`}
          </p>
          <SaveState status={thresholdsSave?.status} error={thresholdsSave?.error} />
          <Button icon={ArrowRight} onClick={() => onNavigate('storage')}>
            Ver Almacenamiento
          </Button>
        </div>
      </Card>

      {/* Puente a Notificaciones y Usuarios. Solo para administradores:
          un botón que lleva a una pantalla que te van a negar es peor
          que no tener botón. */}
      {configura && (
        <>
        <Card className="self-start 2xl:col-span-2">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <BellRing size={14} className="text-accent-text" aria-hidden="true" />
                Notificaciones
              </span>
            }
            subtitle="Canales de salida, reglas de disparo y control de ruido"
            actions={
              <Button variant="primary" icon={ArrowRight} onClick={() => onNavigate('notifications')}>
                Abrir notificaciones
              </Button>
            }
          />
          <p className="px-5 py-4 text-[12.5px] leading-relaxed text-ink-2">
            Correo (SMTP), Google Chat, Telegram, SMS y webhooks tienen su propia sección
            porque son varias pantallas de configuración. Los umbrales de arriba deciden{' '}
            <em className="text-ink-3 not-italic">cuándo</em> hay alerta; las notificaciones,{' '}
            <em className="text-ink-3 not-italic">por dónde</em> sale.
          </p>
        </Card>          <Card className="self-start 2xl:col-span-2">
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Users size={14} className="text-accent-text" aria-hidden="true" />
                  Usuarios y roles
                </span>
              }
              subtitle="Quién entra, con qué permisos y cuándo lo hizo por última vez"
              actions={
                <Button variant="primary" icon={ArrowRight} onClick={() => onNavigate('users')}>
                  Abrir usuarios
                </Button>
              }
            />
            <p className="px-5 py-4 text-[12.5px] leading-relaxed text-ink-2">
              Tres roles: <strong className="font-medium text-ink">Visor</strong> mira,{' '}
              <strong className="font-medium text-ink">Operador</strong> además actúa sobre
              la base, y <strong className="font-medium text-ink">Administrador</strong>{' '}
              además configura. Lo aplica el backend en cada petición, no esta pantalla.
            </p>
          </Card>
        </>
      )}
    </div>
  )
}
