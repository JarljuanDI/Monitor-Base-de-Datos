import { useEffect, useRef, useState } from 'react'
import {
  CircleStop,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  WandSparkles,
  X,
} from 'lucide-react'
import { buildPrompt, contextLabel, runDiagnosis } from '../lib/aiClient.js'
import { api } from '../lib/api.js'
import { useResource } from '../hooks/useResource.js'
import { motivoBloqueo, puedeOperar } from '../lib/roles.js'
import Markdown from './Markdown.jsx'
import { Button, IconButton } from './ui.jsx'
import { viz } from '../lib/theme.js'

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · máxima profundidad' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · equilibrado' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · respuesta rápida' },
]

export default function AIPanel({ open, onClose, context, user }) {
  /* Cada análisis gasta tokens de verdad. No es una vista más: es un gasto,
     y por eso no lo dispara quien solo tiene permiso de mirar. */
  const bloqueo = puedeOperar(user) ? undefined : motivoBloqueo(user, 'operator')
  /* Si el backend tiene o no API key lo dice el backend, no una variable del
     navegador: era posible tener la clave puesta y seguir mostrando «demo». */
  const cfg = useResource(api.config, { enabled: open })
  const isDemo = cfg.data ? !cfg.data.ai.configured : false

  const [prompt, setPrompt] = useState(() => buildPrompt(context))
  const [edited, setEdited] = useState(false)
  const [model, setModel] = useState(MODELS[0].id)
  const [result, setResult] = useState('')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState(null)
  const [pendingScript, setPendingScript] = useState(null)
  const [appliedAt, setAppliedAt] = useState(null)

  const abortRef = useRef(null)
  const outputRef = useRef(null)

  // El panel se remonta cuando cambia el contexto (ver `key` en App.jsx),
  // así que el estado nace limpio sin sincronizarlo desde un efecto.
  useEffect(() => () => abortRef.current?.abort(), [])

  // Seguir el streaming sin saltos si el usuario no ha hecho scroll hacia arriba.
  useEffect(() => {
    const el = outputRef.current
    if (!el || !running) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [result, running])

  const execute = async () => {
    const controller = new AbortController()
    abortRef.current = controller
    setRunning(true)
    setError(null)
    setResult('')
    setAppliedAt(null)
    try {
      await runDiagnosis({
        prompt,
        kind: context?.kind ?? 'health',
        context,
        onToken: setResult,
        signal: controller.signal,
      })
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message)
    } finally {
      setRunning(false)
    }
  }

  const stop = () => abortRef.current?.abort()

  const restorePrompt = () => {
    setPrompt(buildPrompt(context))
    setEdited(false)
  }

  const approxTokens = Math.ceil(prompt.length / 3.8)

  return (
    <aside
      aria-label="Panel de diagnóstico IA"
      inert={!open}
      className={`chrome chrome-overlay fixed inset-y-0 right-0 z-40 flex w-[min(420px,100vw)] shrink-0 flex-col overflow-hidden border-l border-line transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] lg:static lg:z-auto lg:translate-x-0 lg:transition-[width] ${
        open ? 'translate-x-0 lg:w-[420px]' : 'translate-x-full lg:w-0 lg:border-l-0'
      }`}
    >
      <div className="flex w-[min(420px,100vw)] flex-1 flex-col overflow-hidden lg:w-[420px]">
        {/* Cabecera */}
        <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles size={15} strokeWidth={2} className="shrink-0 text-accent-text" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold tracking-tight text-ink">
              Diagnóstico IA
            </h2>
            {isDemo && (
              <span className="shrink-0 rounded border border-line bg-elevated px-1.5 py-0.5 text-[10px] text-ink-3">
                demo
              </span>
            )}
          </div>
          <IconButton icon={X} label="Cerrar panel" onClick={onClose} />
        </header>

        {/* Un solo contenedor con scroll: el prompt queda fijo, el resultado rueda */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Contexto */}
          <div className="shrink-0 border-b border-line px-5 py-3">
            <p className="eyebrow">Contexto enviado</p>
            <p className="mt-1 text-[13px] font-medium text-ink">{contextLabel(context)}</p>
          </div>

          {/* Sección 1 · el prompt */}
          <div className="shrink-0 border-b border-line px-5 py-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="ai-prompt" className="text-xs font-medium text-ink-2">
                Prompt{' '}
                <span className="font-normal text-ink-3">
                  · editable · ~{approxTokens} tokens
                </span>
              </label>
              {edited && (
                <button
                  type="button"
                  onClick={restorePrompt}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-3 transition-colors duration-150 hover:text-ink"
                >
                  <RotateCcw size={11} aria-hidden="true" />
                  Restaurar
                </button>
              )}
            </div>

            <textarea
              id="ai-prompt"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value)
                setEdited(true)
              }}
              spellCheck={false}
              rows={7}
              className="w-full resize-y rounded-lg border border-line bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed text-ink-2 transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none"
            />

            <div className="mt-3 flex items-center gap-2">
              <select
                aria-label="Modelo"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="min-h-9 w-full cursor-pointer rounded-lg border border-line bg-surface-2 px-2 text-[11px] text-ink-2 transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none"
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-2 flex gap-2">
              {running ? (
                <Button variant="ghost" icon={CircleStop} onClick={stop} className="flex-1">
                  Detener
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={WandSparkles}
                  onClick={execute}
                  disabled={Boolean(bloqueo)}
                  title={bloqueo}
                  className="flex-1"
                >
                  Ejecutar análisis
                </Button>
              )}
            </div>
          </div>

          {/* Sección 2 · resultado */}
          <div ref={outputRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12px]"
                style={{
                  color: viz.status.critical,
                  borderColor: `${viz.status.critical}40`,
                  backgroundColor: `${viz.status.critical}14`,
                }}
              >
                <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {!result && !running && !error && (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <Sparkles size={22} strokeWidth={1.5} className="text-ink-3" aria-hidden="true" />
                <p className="mt-3 text-[13px] text-ink-2">Sin análisis todavía</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
                  Revisa el prompt y ejecuta el análisis, o abre este panel desde un
                  bloqueo o una query lenta para cargar su contexto.
                </p>
              </div>
            )}

            {running && !result && (
              <div className="space-y-2.5" aria-live="polite">
                <p className="text-[12px] text-ink-3">Consultando al modelo…</p>
                {[88, 96, 72, 92, 60].map((w, i) => (
                  <div
                    key={i}
                    className="h-2.5 animate-pulse rounded bg-elevated"
                    style={{ width: `${w}%`, animationDelay: `${i * 90}ms` }}
                  />
                ))}
              </div>
            )}

            {result && (
              <div aria-live="polite">
                <Markdown
                  content={result}
                  onApply={(code) => setPendingScript(code)}
                  className={running ? 'caret-stream' : undefined}
                />
              </div>
            )}

            {appliedAt && (
              <div
                role="status"
                className="mt-3 rounded-lg border px-3 py-2.5 text-[12px]"
                style={{
                  color: viz.status.good,
                  borderColor: `${viz.status.good}40`,
                  backgroundColor: `${viz.status.good}14`,
                }}
              >
                Script ejecutado a las {appliedAt}. Revisa el resultado en Sesiones.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmación antes de una acción destructiva */}
      {pendingScript && (
        <ConfirmApply
          code={pendingScript}
          onCancel={() => setPendingScript(null)}
          onConfirm={() => {
            setPendingScript(null)
            setAppliedAt(new Date().toTimeString().slice(0, 5))
          }}
        />
      )}
    </aside>
  )
}

function ConfirmApply({ code, onCancel, onConfirm }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-lg rounded-xl border border-line bg-surface-2 shadow-2xl"
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <TriangleAlert
            size={18}
            className="mt-0.5 shrink-0"
            style={{ color: viz.status.warning }}
            aria-hidden="true"
          />
          <div>
            <h3 id="confirm-title" className="text-sm font-semibold text-ink">
              Ejecutar script en producción
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-3">
              Se ejecutará sobre <strong className="text-ink-2">prod-sales-primary</strong>.
              Esta acción no se puede deshacer automáticamente.
            </p>
          </div>
        </div>
        <pre className="max-h-56 overflow-auto border-b border-line bg-surface px-5 py-3">
          <code className="font-mono text-[11.5px] leading-relaxed whitespace-pre text-code-fg">
            {code}
          </code>
        </pre>
        <div className="flex justify-end gap-2 px-5 py-3">
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            Ejecutar script
          </Button>
        </div>
      </div>
    </div>
  )
}
