import { Check, Inbox, LoaderCircle, RefreshCw, TriangleAlert, Unplug } from 'lucide-react'
import { Button, Card } from './ui.jsx'
import { viz } from '../lib/theme.js'

/* ---------------------------------------------------------------- */
/* Carga                                                              */
/* ---------------------------------------------------------------- */

/** Bloque gris que ocupa el sitio del contenido mientras llega. */
export function Skeleton({ className = '', style }) {
  return (
    <div
      className={`animate-pulse rounded-md bg-elevated ${className}`}
      style={style}
      aria-hidden="true"
    />
  )
}

/**
 * Esqueleto de una tarjeta. Reserva la altura real para que no salte el
 * layout cuando entran los datos.
 */
export function CardSkeleton({ height = 180, lines = 0 }) {
  return (
    <Card className="p-5" aria-busy="true">
      <Skeleton className="h-2.5 w-28" />
      {lines > 0 ? (
        <div className="mt-4 space-y-2.5">
          {Array.from({ length: lines }, (_, i) => (
            <Skeleton
              key={i}
              className="h-3"
              style={{ width: `${95 - i * 7}%`, animationDelay: `${i * 80}ms` }}
            />
          ))}
        </div>
      ) : (
        <Skeleton className="mt-4 w-full" style={{ height }} />
      )}
    </Card>
  )
}

/** Varias filas, para tablas y listas. */
export function RowsSkeleton({ rows = 6 }) {
  return (
    <div className="divide-y divide-line" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-3.5">
          <Skeleton className="h-3 w-12" style={{ animationDelay: `${i * 60}ms` }} />
          <Skeleton className="h-3 w-28" style={{ animationDelay: `${i * 60}ms` }} />
          <Skeleton className="h-3 w-16" style={{ animationDelay: `${i * 60}ms` }} />
          <Skeleton className="h-3 flex-1" style={{ animationDelay: `${i * 60}ms` }} />
        </div>
      ))}
    </div>
  )
}

/* ---------------------------------------------------------------- */
/* Error                                                              */
/* ---------------------------------------------------------------- */

/**
 * Un error sin salida es un callejón: siempre lleva reintento, y cuando el
 * fallo es «no hay backend» lo dice con esas palabras en vez de un código.
 */
export function ErrorState({ error, onRetry, compact = false }) {
  /* 0 es fallo de red; 502/503/504 los devuelve el proxy (Vite o nginx)
     cuando no alcanza al backend. Los cuatro significan lo mismo para quien
     mira la pantalla, así que se dicen con palabras en vez de con un código. */
  const offline = error?.status === 0 || [502, 503, 504].includes(error?.status)
  const Icon = offline ? Unplug : TriangleAlert

  return (
    <div
      role="alert"
      className={`flex items-start gap-3 rounded-(--radius-card) border px-4 ${compact ? 'py-3' : 'py-5'}`}
      style={{
        borderColor: `${viz.status.critical}3d`,
        backgroundColor: `${viz.status.critical}0f`,
      }}
    >
      <Icon
        size={16}
        className="mt-0.5 shrink-0"
        style={{ color: viz.status.critical }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink">
          {offline ? 'Sin conexión con el backend' : 'No se pudieron cargar los datos'}
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          {offline
            ? 'El servidor de ./api no responde. Levántalo con npm.cmd run dev dentro de esa carpeta.'
            : (error?.message ?? 'Error desconocido')}
        </p>
        {error?.hint && (
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">{error.hint}</p>
        )}
      </div>
      {onRetry && (
        <Button icon={RefreshCw} onClick={onRetry} className="shrink-0">
          Reintentar
        </Button>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- */
/* Vacío                                                              */
/* ---------------------------------------------------------------- */

export function EmptyState({ title, detail, icon: Icon = Inbox, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <Icon size={22} strokeWidth={1.5} className="text-ink-3" aria-hidden="true" />
      <p className="mt-3 text-[13px] text-ink-2">{title}</p>
      {detail && (
        <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-ink-3">
          {detail}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/* ---------------------------------------------------------------- */

/**
 * Envoltura para contenido que se refresca: mientras llega la versión nueva
 * se mantiene la anterior, algo apagada. Sin parpadeo y sin saltos.
 */
export function Refreshing({ stale, children }) {
  return (
    <div
      className={stale ? 'opacity-60 transition-opacity duration-200' : undefined}
      aria-busy={stale || undefined}
    >
      {children}
    </div>
  )
}

/* ---------------------------------------------------------------- */

/**
 * Señal de guardado para formularios sin botón de «Guardar».
 *
 * Sin esto, mover un deslizador no se distingue de no haberlo movido: el
 * usuario no sabe si su cambio llegó al backend o se quedó en la pantalla.
 */
export function SaveState({ status, error }) {
  if (status === 'saving') {
    return (
      <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3" role="status">
        <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
        Guardando…
      </span>
    )
  }
  if (status === 'saved') {
    return (
      <span
        className="flex items-center gap-1.5 text-[11.5px]"
        style={{ color: viz.status.good }}
        role="status"
      >
        <Check size={12} aria-hidden="true" />
        Guardado
      </span>
    )
  }
  if (status === 'error') {
    return (
      <span
        className="flex items-center gap-1.5 text-[11.5px]"
        style={{ color: viz.status.critical }}
        role="alert"
      >
        <TriangleAlert size={12} aria-hidden="true" />
        No se pudo guardar: {error?.message ?? 'error desconocido'}
      </span>
    )
  }
  return null
}
