import { useEffect, useId, useState } from 'react'
import { Check, Eye, EyeOff, X } from 'lucide-react'
import { healthLevels, viz } from '../lib/theme.js'

/* ---------------------------------------------------------------- */
/* Superficies                                                        */
/* ---------------------------------------------------------------- */

export function Card({ children, accent = false, className = '', ...rest }) {
  return (
    <section
      className={`card-depth rounded-(--radius-card) ${accent ? 'card-accent' : ''} ${className}`}
      {...rest}
    >
      {children}
    </section>
  )
}

export function CardHeader({ title, subtitle, actions }) {
  return (
    <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
        {subtitle && (
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}

/* ---------------------------------------------------------------- */
/* Controles                                                          */
/* ---------------------------------------------------------------- */

const VARIANTS = {
  primary: 'btn-primary text-white disabled:bg-none disabled:bg-line-2 disabled:text-ink-3',
  ghost:
    'border border-white/8 bg-white/3 text-ink-2 hover:border-line-2 hover:bg-white/7 hover:text-ink disabled:text-ink-3',
  danger:
    'border border-[#d03b3b]/40 bg-[#d03b3b]/12 text-[#ec8e8e] hover:bg-[#d03b3b]/20 hover:text-[#f2b4b4]',
}

export function Button({
  children,
  variant = 'ghost',
  icon: Icon,
  className = '',
  ...rest
}) {
  return (
    <button
      type="button"
      className={`press inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-3.5 text-xs font-medium disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {Icon && <Icon size={14} strokeWidth={2} aria-hidden="true" />}
      {children}
    </button>
  )
}

export function IconButton({ icon: Icon, label, className = '', ...rest }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`press inline-flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-ink-3 hover:bg-hover hover:text-ink ${className}`}
      {...rest}
    >
      <Icon size={16} strokeWidth={2} aria-hidden="true" />
    </button>
  )
}

/* ---------------------------------------------------------------- */
/* Estado — color + icono + texto, nunca color solo                   */
/* ---------------------------------------------------------------- */

export function StatusPill({ level = 'good', label, icon: Icon }) {
  const token = healthLevels[level] ?? healthLevels.good
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap"
      style={{
        color: token.color,
        borderColor: `${token.color}40`,
        backgroundColor: `${token.color}14`,
      }}
    >
      {Icon ? (
        <Icon size={12} strokeWidth={2.5} aria-hidden="true" />
      ) : (
        <span
          className="size-1.5 rounded-full"
          style={{ backgroundColor: token.color }}
          aria-hidden="true"
        />
      )}
      {label ?? token.label}
    </span>
  )
}

/* ---------------------------------------------------------------- */
/* Sparkline — contexto para una cifra, sin ejes ni etiquetas         */
/* ---------------------------------------------------------------- */

export function Sparkline({ values, color, width = 110, height = 32 }) {
  const uid = useId().replace(/:/g, '')
  if (!values?.length) return null

  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const step = width / (values.length - 1)
  const coords = values.map((v, i) => [
    i * step,
    height - ((v - min) / span) * (height - 3) - 1.5,
  ])
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} ${width},${height} 0,${height}`
  const [lastX, lastY] = coords.at(-1)

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`spark-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.3} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#spark-${uid})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* El último punto ancla la lectura: «aquí estamos ahora» */}
      <circle cx={lastX} cy={lastY} r="2.5" fill={color} />
    </svg>
  )
}

/* ---------------------------------------------------------------- */
/* Varios                                                             */
/* ---------------------------------------------------------------- */

export function Field({ label, hint, children, htmlFor }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-ink-2">
        {label}
      </label>
      {children}
      {hint && <p className="text-[11px] leading-relaxed text-ink-3">{hint}</p>}
    </div>
  )
}

/* ---------------------------------------------------------------- */
/* Modal — una sola implementación para confirmar y para informar     */
/* ---------------------------------------------------------------- */

const SIZES = { md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }

export function Modal({
  title,
  subtitle,
  icon: Icon,
  iconColor,
  size = 'lg',
  onClose,
  children,
  footer,
}) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-6 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card-depth flex max-h-[86vh] w-full ${SIZES[size]} flex-col rounded-(--radius-card)`}
      >
        <header className="flex shrink-0 items-start gap-3 border-b border-line px-5 py-4">
          {Icon && (
            <Icon
              size={18}
              className="mt-0.5 shrink-0"
              style={{ color: iconColor }}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-ink">{title}</h3>
            {subtitle && (
              <p className="mt-1 text-xs leading-relaxed text-ink-3">{subtitle}</p>
            )}
          </div>
          <IconButton icon={X} label="Cerrar" onClick={onClose} className="-mt-1.5 -mr-2" />
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <footer className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>
  )
}

/** Bloque de código con el mismo tratamiento en toda la app. */
export function CodeBlock({ code, className = '' }) {
  return (
    <pre className={`overflow-x-auto rounded-lg border border-line bg-plane px-3 py-2.5 ${className}`}>
      <code className="font-mono text-[11.5px] leading-relaxed whitespace-pre text-code-fg">
        {code}
      </code>
    </pre>
  )
}

/* ---------------------------------------------------------------- */
/* Interruptor                                                        */
/* ---------------------------------------------------------------- */

export function Toggle({ checked, onChange, label, disabled = false, title }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? 'bg-accent' : 'bg-line-2'
      }`}
    >
      <span
        className={`inline-block size-3.5 rounded-full bg-white shadow transition-transform duration-150 ${
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
        }`}
        aria-hidden="true"
      />
    </button>
  )
}

/* ---------------------------------------------------------------- */
/* Campo de secreto — de solo escritura                               */
/* ---------------------------------------------------------------- */

/**
 * Un secreto guardado no vuelve al navegador: solo se sabe si existe. Por eso
 * este campo muestra «configurado» y permite reemplazarlo, nunca leerlo.
 */
export function SecretField({ label, hint, configured, onSave, onClear }) {
  const id = useId()
  const [editing, setEditing] = useState(!configured)
  const [value, setValue] = useState('')
  const [reveal, setReveal] = useState(false)

  if (configured && !editing) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-ink-2">{label}</span>
        <div className="flex min-h-9 items-center gap-2 rounded-lg border border-line bg-plane px-3">
          <Check size={13} style={{ color: viz.status.good }} aria-hidden="true" />
          <span className="text-xs text-ink-2">Configurado</span>
          <span className="font-mono text-xs text-ink-3" aria-hidden="true">
            ••••••••••
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setValue('')
                setEditing(true)
              }}
              className="cursor-pointer rounded px-2 py-1 text-[11px] text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
            >
              Reemplazar
            </button>
            <button
              type="button"
              onClick={onClear}
              className="cursor-pointer rounded px-2 py-1 text-[11px] text-ink-3 transition-colors duration-150 hover:bg-[#d03b3b]/15 hover:text-[#ec8e8e]"
            >
              Borrar
            </button>
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-ink-3">
          El valor vive en el backend. Esta pantalla nunca lo recibe de vuelta.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-ink-2">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <input
            id={id}
            type={reveal ? 'text' : 'password'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            className={`${inputClass} pr-9`}
          />
          <button
            type="button"
            onClick={() => setReveal((r) => !r)}
            aria-label={reveal ? 'Ocultar' : 'Mostrar'}
            className="absolute top-1/2 right-1 -translate-y-1/2 cursor-pointer rounded p-1.5 text-ink-3 transition-colors duration-150 hover:text-ink"
          >
            {reveal ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
        <Button
          variant="primary"
          disabled={!value}
          onClick={() => {
            onSave(value)
            setValue('')
            setReveal(false)
            setEditing(false)
          }}
        >
          Guardar
        </Button>
        {configured && (
          <Button
            onClick={() => {
              setValue('')
              setEditing(false)
            }}
          >
            Cancelar
          </Button>
        )}
      </div>
      {hint && <p className="text-[11px] leading-relaxed text-ink-3">{hint}</p>}
    </div>
  )
}

export const inputClass =
  'min-h-9 w-full rounded-lg border border-line bg-plane px-3 text-xs text-ink placeholder:text-ink-3 transition-colors duration-150 hover:border-line-2 focus:border-accent focus:outline-none'
