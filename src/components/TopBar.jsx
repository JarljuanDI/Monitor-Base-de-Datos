import { Menu, PanelRightClose, PanelRightOpen, RefreshCw } from 'lucide-react'
import { IconButton } from './ui.jsx'

const RANGES = ['15 m', '1 h', '6 h', '24 h']

export default function TopBar({
  title,
  subtitle,
  range,
  onRangeChange,
  showRange = true,
  aiOpen,
  onToggleAI,
  updatedAt,
  onOpenNav,
  onRefresh,
}) {
  return (
    <header className="chrome flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4 lg:px-6">
      {/* La barra lateral se esconde bajo lg: aquí está la forma de abrirla */}
      <IconButton
        icon={Menu}
        label="Abrir navegación"
        onClick={onOpenNav}
        className="-ml-1 shrink-0 lg:hidden"
      />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[15px] font-semibold tracking-tight text-ink">
          {title}
        </h1>
        {subtitle && <p className="truncate text-xs text-ink-3">{subtitle}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {showRange && (
          <>
            <span className="hidden text-[11px] text-ink-3 lg:inline">
              Actualizado {updatedAt}
            </span>
            {/* Una sola fila de filtros, por encima de todo lo que afecta */}
            {/* El rango es secundario: bajo md cede el sitio al título */}
            <div
              role="group"
              aria-label="Rango de tiempo"
              className="hidden items-center gap-0.5 rounded-[10px] border border-line bg-surface-2 p-0.5 md:flex"
            >
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onRangeChange(r)}
                  aria-pressed={range === r}
                  className={`min-h-7 cursor-pointer rounded-md px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                    range === r
                      ? 'bg-elevated text-ink'
                      : 'text-ink-3 hover:bg-hover hover:text-ink-2'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <IconButton
              icon={RefreshCw}
              label="Actualizar métricas"
              onClick={onRefresh}
              className="hidden sm:inline-flex"
            />
          </>
        )}
        <IconButton
          icon={aiOpen ? PanelRightClose : PanelRightOpen}
          label={aiOpen ? 'Cerrar panel de diagnóstico IA' : 'Abrir panel de diagnóstico IA'}
          onClick={onToggleAI}
          className={aiOpen ? 'text-accent-text' : undefined}
        />
      </div>
    </header>
  )
}
