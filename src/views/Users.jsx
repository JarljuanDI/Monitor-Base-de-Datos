import { useState } from 'react'
import {
  KeyRound,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users as UsersIcon,
} from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  Field,
  Modal,
  StatusPill,
  Toggle,
  inputClass,
} from '../components/ui.jsx'
import { CardSkeleton, ErrorState } from '../components/states.jsx'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { ROLE_HINT, ROLE_LABEL } from '../lib/roles.js'
import { horaLocal } from '../lib/time.js'
import { viz } from '../lib/theme.js'

const ROLES = ['viewer', 'operator', 'admin']

function fecha(iso) {
  if (!iso) return 'Nunca'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const hoy = new Date().toDateString() === d.toDateString()
  return hoy
    ? `Hoy ${horaLocal(iso)}`
    : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })
}

/* ---------------------------------------------------------------- */

function NuevoUsuario({ onCrear, onCerrar }) {
  const [form, setForm] = useState({
    username: '',
    name: '',
    role: 'viewer',
    password: '',
  })
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const enviar = async () => {
    setEnviando(true)
    setError(null)
    try {
      await onCrear(form)
      onCerrar()
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  return (
    <Modal
      title="Nuevo usuario"
      subtitle="Tendrá que cambiar la contraseña la primera vez que entre."
      icon={UserPlus}
      size="md"
      onClose={onCerrar}
      footer={
        <>
          <Button onClick={onCerrar}>Cancelar</Button>
          <Button
            variant="primary"
            icon={UserPlus}
            onClick={enviar}
            disabled={enviando || !form.username || form.password.length < 12}
          >
            {enviando ? 'Creando…' : 'Crear usuario'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5">
        {error && (
          <p
            role="alert"
            className="rounded-lg px-3 py-2.5 text-[12px] leading-relaxed"
            style={{ color: viz.status.critical, backgroundColor: `${viz.status.critical}14` }}
          >
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Usuario"
            htmlFor="nu-user"
            hint="Minúsculas, sin espacios. Es con lo que entra."
          >
            <input
              id="nu-user"
              className={inputClass}
              value={form.username}
              onChange={(e) => set('username', e.target.value.toLowerCase())}
              autoCapitalize="none"
              placeholder="jperez"
            />
          </Field>
          <Field label="Nombre" htmlFor="nu-name" hint="El que se ve en la auditoría.">
            <input
              id="nu-name"
              className={inputClass}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Juana Pérez"
            />
          </Field>
        </div>

        <Field label="Rol" htmlFor="nu-role" hint={ROLE_HINT[form.role]}>
          <select
            id="nu-role"
            className={`${inputClass} cursor-pointer`}
            value={form.role}
            onChange={(e) => set('role', e.target.value)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Contraseña inicial"
          htmlFor="nu-pass"
          hint="Mínimo 12 caracteres. Se la entregas por un canal aparte; aquí no vuelve a verse."
        >
          <input
            id="nu-pass"
            type="password"
            className={inputClass}
            value={form.password}
            onChange={(e) => set('password', e.target.value)}
            autoComplete="new-password"
          />
        </Field>
      </div>
    </Modal>
  )
}

/* ---------------------------------------------------------------- */

function Restablecer({ user, onGuardar, onCerrar }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)

  const enviar = async () => {
    setEnviando(true)
    setError(null)
    try {
      await onGuardar(password)
      onCerrar()
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  return (
    <Modal
      title={`Restablecer la contraseña de ${user.username}`}
      subtitle="Se cierran todas sus sesiones y tendrá que cambiarla al volver a entrar."
      icon={KeyRound}
      size="md"
      onClose={onCerrar}
      footer={
        <>
          <Button onClick={onCerrar}>Cancelar</Button>
          <Button
            variant="primary"
            icon={KeyRound}
            onClick={enviar}
            disabled={enviando || password.length < 12}
          >
            {enviando ? 'Guardando…' : 'Restablecer'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5">
        {error && (
          <p
            role="alert"
            className="rounded-lg px-3 py-2.5 text-[12px]"
            style={{ color: viz.status.critical, backgroundColor: `${viz.status.critical}14` }}
          >
            {error}
          </p>
        )}
        <Field label="Contraseña nueva" htmlFor="rp-pass" hint="Mínimo 12 caracteres.">
          <input
            id="rp-pass"
            type="password"
            className={inputClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
          />
        </Field>
      </div>
    </Modal>
  )
}

/* ---------------------------------------------------------------- */

export default function Users({ yo }) {
  const { data, error, loading, reload } = useResource(api.users)
  const [nuevo, setNuevo] = useState(false)
  const [restablecer, setRestablecer] = useState(null)
  const [borrar, setBorrar] = useState(null)
  const [fallo, setFallo] = useState(null)

  const hacer = async (fn) => {
    setFallo(null)
    try {
      await fn()
      await reload()
    } catch (err) {
      setFallo(err)
    }
  }

  if (loading) return <CardSkeleton height={320} />
  if (error && !data) return <ErrorState error={error} onRetry={reload} />
  if (!data) return null

  const users = data.users ?? []
  const admins = users.filter((u) => u.role === 'admin' && !u.disabled).length

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <UsersIcon size={14} className="text-accent-text" aria-hidden="true" />
              Usuarios
            </span>
          }
          subtitle={`${users.length} en total · ${admins} administrador${admins === 1 ? '' : 'es'} · ${data.sesionesAbiertas} sesión${data.sesionesAbiertas === 1 ? '' : 'es'} abierta${data.sesionesAbiertas === 1 ? '' : 's'}`}
          actions={
            <Button variant="primary" icon={UserPlus} onClick={() => setNuevo(true)}>
              Nuevo usuario
            </Button>
          }
        />

        {fallo && (
          <div className="px-5 pt-4">
            <ErrorState error={fallo} onRetry={reload} compact />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line">
                {['Usuario', 'Rol', 'Activo', 'Último acceso', ''].map((h) => (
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
              {users.map((u) => {
                const soyYo = u.id === yo?.id
                return (
                  <tr key={u.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3">
                      <p className="flex items-center gap-2 text-[12.5px] text-ink">
                        {u.name}
                        {soyYo && (
                          <span className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink-3">
                            tú
                          </span>
                        )}
                        {u.mustChangePassword && (
                          <StatusPill level="warning" label="Debe cambiar la clave" />
                        )}
                      </p>
                      <p className="font-mono text-[11px] text-ink-3">{u.username}</p>
                    </td>

                    <td className="px-5 py-3">
                      <select
                        aria-label={`Rol de ${u.username}`}
                        className={`${inputClass} w-44 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50`}
                        value={u.role}
                        /* Bajarse a uno mismo el rol deja esta pantalla
                           inaccesible para quien la está usando. */
                        disabled={soyYo}
                        title={soyYo ? 'No puedes cambiarte el rol a ti mismo' : undefined}
                        onChange={(e) =>
                          hacer(() => api.updateUser(u.id, { role: e.target.value }))
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="px-5 py-3">
                      <Toggle
                        checked={!u.disabled}
                        onChange={(v) => hacer(() => api.updateUser(u.id, { disabled: !v }))}
                        label={`Cuenta de ${u.username} activa`}
                        disabled={soyYo}
                      />
                    </td>

                    <td className="px-5 py-3 text-[12px] text-ink-2 tabular-nums">
                      {fecha(u.lastLogin)}
                    </td>

                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        <Button icon={KeyRound} onClick={() => setRestablecer(u)}>
                          Clave
                        </Button>
                        <Button
                          icon={Trash2}
                          onClick={() => setBorrar(u)}
                          disabled={soyYo}
                          title={soyYo ? 'No puedes borrar tu propia cuenta' : undefined}
                        >
                          Borrar
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-start gap-2.5 border-t border-line px-5 py-3">
          <ShieldAlert size={13} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          <p className="text-[11.5px] leading-relaxed text-ink-3">
            Cambiar un rol o deshabilitar una cuenta cierra sus sesiones al instante, no
            cuando caduquen. El backend no deja quedarse sin ningún administrador
            habilitado: sin eso, recuperar el acceso pasa por editar un JSON dentro del
            contenedor.
          </p>
        </div>
      </Card>

      {/* Qué puede cada rol, para no tener que recordarlo */}
      <Card>
        <CardHeader title="Qué puede cada rol" subtitle="Lo aplica el backend, no la pantalla" />
        <ul className="divide-y divide-line">
          {ROLES.map((r) => (
            <li key={r} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3">
              <span className="w-32 shrink-0 text-[12.5px] font-medium text-ink">
                {ROLE_LABEL[r]}
              </span>
              <span className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink-3">
                {ROLE_HINT[r]}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {nuevo && (
        <NuevoUsuario
          onCrear={async (form) => {
            await api.createUser(form)
            await reload()
          }}
          onCerrar={() => setNuevo(false)}
        />
      )}

      {restablecer && (
        <Restablecer
          user={restablecer}
          onGuardar={async (password) => {
            await api.resetUserPassword(restablecer.id, password)
            await reload()
          }}
          onCerrar={() => setRestablecer(null)}
        />
      )}

      {borrar && (
        <Modal
          title={`¿Borrar a ${borrar.username}?`}
          subtitle="Se cierran sus sesiones y la cuenta desaparece. No se puede deshacer."
          icon={Trash2}
          iconColor={viz.status.critical}
          size="md"
          onClose={() => setBorrar(null)}
          footer={
            <>
              <Button onClick={() => setBorrar(null)}>Cancelar</Button>
              <Button
                variant="primary"
                icon={Trash2}
                onClick={() => {
                  hacer(() => api.deleteUser(borrar.id))
                  setBorrar(null)
                }}
              >
                Borrar definitivamente
              </Button>
            </>
          }
        >
          <p className="px-5 py-5 text-[12.5px] leading-relaxed text-ink-2">
            {borrar.name} ({borrar.username}) tiene el rol de{' '}
            <strong className="font-medium text-ink">{ROLE_LABEL[borrar.role]}</strong>. Si
            solo quieres quitarle el acceso un tiempo, deshabilitar la cuenta conserva su
            rastro en la auditoría y se revierte con un clic.
          </p>
        </Modal>
      )}
    </div>
  )
}
