import { useState } from 'react'
import { Database, KeyRound, LoaderCircle, LogIn, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Button, Field, inputClass } from '../components/ui.jsx'
import { api } from '../lib/api.js'
import { ROLE_LABEL } from '../lib/roles.js'
import { viz } from '../lib/theme.js'

/* ---------------------------------------------------------------- */

function Marco({ icon: Icon, titulo, subtitulo, children }) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="card-depth w-full max-w-[380px] overflow-hidden rounded-2xl">
        <div className="flex flex-col items-center gap-2.5 px-7 pt-8 pb-5 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-accent/15 text-accent-text">
            <Icon size={21} strokeWidth={2} aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-[15px] font-semibold tracking-tight text-ink">{titulo}</h1>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{subtitulo}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}

function Aviso({ error }) {
  if (!error) return null
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg px-3 py-2.5 text-[12px] leading-relaxed"
      style={{
        color: viz.status.critical,
        backgroundColor: `${viz.status.critical}14`,
      }}
    >
      <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{error}</span>
    </p>
  )
}

/* ---------------------------------------------------------------- */

export default function Login({ onEntrar }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)

  const enviar = async (e) => {
    e.preventDefault()
    setEnviando(true)
    setError(null)
    try {
      await api.login(username, password)
      /* La contraseña no se guarda en ningún estado que sobreviva a esto:
         en cuanto el backend responde, deja de existir en la página. */
      setPassword('')
      onEntrar()
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  return (
    <Marco
      icon={Database}
      titulo="Sentinel DB"
      subtitulo="Identifícate para ver el estado de la base"
    >
      <form onSubmit={enviar} className="space-y-4 border-t border-line px-7 py-6">
        <Aviso error={error} />

        <Field label="Usuario" htmlFor="login-user">
          <input
            id="login-user"
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
            required
          />
        </Field>

        <Field label="Contraseña" htmlFor="login-pass">
          <input
            id="login-pass"
            type="password"
            className={inputClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </Field>

        <Button
          variant="primary"
          type="submit"
          icon={enviando ? LoaderCircle : LogIn}
          disabled={enviando || !username || !password}
          className="w-full justify-center"
        >
          {enviando ? 'Entrando…' : 'Entrar'}
        </Button>

        <p className="text-center text-[11px] leading-relaxed text-ink-3">
          ¿Primera vez? El administrador inicial y su contraseña se imprimen en el log
          del backend durante el primer arranque.
        </p>
      </form>
    </Marco>
  )
}

/* ---------------------------------------------------------------- */

/**
 * Cambio de contraseña obligatorio.
 *
 * Aparece cuando la contraseña la puso otra persona: el administrador
 * inicial generado al arrancar, o un restablecimiento. No es una pantalla
 * que se pueda saltar cerrándola — el backend responde 403 a todo lo demás
 * hasta que se cambia.
 */
export function ChangePassword({ user, onListo, onSalir }) {
  const [actual, setActual] = useState('')
  const [nueva, setNueva] = useState('')
  const [repetida, setRepetida] = useState('')
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)

  const coinciden = nueva.length > 0 && nueva === repetida
  const puede = actual && coinciden && !enviando

  const enviar = async (e) => {
    e.preventDefault()
    if (!coinciden) {
      setError('la contraseña nueva y su repetición no coinciden')
      return
    }
    setEnviando(true)
    setError(null)
    try {
      await api.changePassword(actual, nueva)
      setActual('')
      setNueva('')
      setRepetida('')
      onListo()
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  return (
    <Marco
      icon={ShieldCheck}
      titulo="Cambia tu contraseña"
      subtitulo={`Entraste como ${user?.name ?? user?.username} (${ROLE_LABEL[user?.role] ?? '—'}) con una contraseña que puso otra persona.`}
    >
      <form onSubmit={enviar} className="space-y-4 border-t border-line px-7 py-6">
        <Aviso error={error} />

        <Field label="Contraseña actual" htmlFor="cp-actual">
          <input
            id="cp-actual"
            type="password"
            className={inputClass}
            value={actual}
            onChange={(e) => setActual(e.target.value)}
            autoComplete="current-password"
            autoFocus
            required
          />
        </Field>

        <Field
          label="Contraseña nueva"
          htmlFor="cp-nueva"
          hint="Mínimo 12 caracteres. Una frase que recuerdes vale más que ocho símbolos raros."
        >
          <input
            id="cp-nueva"
            type="password"
            className={inputClass}
            value={nueva}
            onChange={(e) => setNueva(e.target.value)}
            autoComplete="new-password"
            minLength={12}
            required
          />
        </Field>

        <Field label="Repítela" htmlFor="cp-repetida">
          <input
            id="cp-repetida"
            type="password"
            className={inputClass}
            value={repetida}
            onChange={(e) => setRepetida(e.target.value)}
            autoComplete="new-password"
            required
            aria-invalid={repetida.length > 0 && !coinciden}
          />
        </Field>

        {repetida.length > 0 && !coinciden && (
          <p className="text-[11.5px]" style={{ color: viz.status.warning }}>
            No coinciden todavía.
          </p>
        )}

        <Button
          variant="primary"
          type="submit"
          icon={enviando ? LoaderCircle : KeyRound}
          disabled={!puede}
          className="w-full justify-center"
        >
          {enviando ? 'Guardando…' : 'Cambiar y continuar'}
        </Button>

        <button
          type="button"
          onClick={onSalir}
          className="w-full cursor-pointer text-center text-[11.5px] text-ink-3 transition-colors duration-150 hover:text-ink"
        >
          Salir sin cambiarla
        </button>
      </form>
    </Marco>
  )
}
