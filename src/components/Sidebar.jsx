import { useEffect, useRef, useState } from 'react'
import {
  BellRing,
  Bot,
  Check,
  ChevronsUpDown,
  Database,
  Gauge,
  HardDrive,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Network,
  Radio,
  Settings,
  Users,
} from 'lucide-react'
import { connections } from '../data/mockData.js'
import { ROLE_LABEL, tieneRol } from '../lib/roles.js'
import { viz } from '../lib/theme.js'

const GROUPS = [
  {
    label: 'Monitoreo',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'live', label: 'En vivo', icon: Radio },
      { id: 'sessions', label: 'Sesiones', icon: Network },
    ],
  },
  {
    label: 'Análisis',
    items: [
      { id: 'profiler', label: 'Query Profiler', icon: Gauge },
      { id: 'storage', label: 'Almacenamiento', icon: HardDrive },
      { id: 'agents', label: 'Agentes', icon: Bot },
      { id: 'incidents', label: 'Incidentes', icon: History },
    ],
  },
  {
    label: 'Sistema',
    items: [
      /* `min` esconde lo que el backend va a rechazar igualmente. No es la
         barrera —esa está en el servidor— sino la cortesía de no ofrecer
         una puerta cerrada. */
      { id: 'notifications', label: 'Notificaciones', icon: BellRing, min: 'admin' },
      { id: 'users', label: 'Usuarios', icon: Users, min: 'admin' },
      { id: 'settings', label: 'Configuración', icon: Settings },
    ],
  },
]

const ENGINE_BADGE = { postgres: 'PG', oracle: 'ORA', mysql: 'MY', sqlserver: 'MS' }

function ConnectionPicker({ active, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => !ref.current?.contains(e.target) && setOpen(false)
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative px-3 pb-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-white/4 px-3 text-left transition-colors duration-150 hover:border-line-2 hover:bg-white/7"
      >
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-[9px] font-bold"
          style={{ color: viz.series[0], backgroundColor: `${viz.series[0]}1f` }}
        >
          {ENGINE_BADGE[active.engine]}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[12px] font-medium text-ink">
            {active.name}
          </span>
          <span className="block truncate text-[10.5px] text-ink-3">
            {active.engineLabel}
          </span>
        </span>
        <ChevronsUpDown size={13} className="shrink-0 text-ink-3" aria-hidden="true" />
      </button>

      {open && (
        <ul
          role="listbox"
          className="card-depth absolute right-3 left-3 z-20 mt-1 overflow-hidden rounded-xl py-1"
        >
          {connections.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={c.id === active.id}
                onClick={() => {
                  onChange(c)
                  setOpen(false)
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors duration-150 hover:bg-hover"
              >
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-[9px] font-bold"
                  style={{ color: viz.series[0], backgroundColor: `${viz.series[0]}1f` }}
                >
                  {ENGINE_BADGE[c.engine]}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[12px] text-ink">{c.name}</span>
                  <span className="block truncate text-[10.5px] text-ink-3">
                    {c.engineLabel}
                  </span>
                </span>
                {c.id === active.id && (
                  <Check size={13} className="shrink-0 text-accent-text" aria-hidden="true" />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function Sidebar({
  view,
  onChange,
  badges = {},
  connection,
  onConnectionChange,
  onShowAccess,
  user,
  onSalir,
  open = false,
  onClose,
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <>
      {/* Velo solo en pantallas angostas, donde la barra flota por encima */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <nav
        aria-label="Navegación principal"
        className={`chrome chrome-overlay fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-line transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] lg:static lg:z-auto lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
      <div className="flex items-center gap-2.5 px-5 py-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
          <Database size={17} strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold tracking-tight text-ink">Sentinel DB</p>
          <p className="text-[11px] text-ink-3">Observabilidad</p>
        </div>
      </div>

      <ConnectionPicker active={connection} onChange={onConnectionChange} />

      <div className="flex-1 overflow-y-auto px-3 py-1">
        {GROUPS.map((group) => ({
          ...group,
          items: group.items.filter((i) => tieneRol(user, i.min ?? 'viewer')),
        }))
          .filter((group) => group.items.length > 0)
          .map((group) => (
          <div key={group.label} className="mb-3 last:mb-0">
            <p className="px-3 pb-1.5 text-[10px] font-semibold tracking-wider text-ink-3 uppercase">
              {group.label}
            </p>
            <ul className="flex flex-col gap-0.5">
              {group.items.map(({ id, label, icon: Icon }) => {
                const activeItem = view === id
                const badge = badges[id]
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => onChange(id)}
                      aria-current={activeItem ? 'page' : undefined}
                      className={`relative flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 text-[13px] transition-colors duration-150 ${
                        activeItem
                          ? 'bg-white/8 font-medium text-ink'
                          : 'text-ink-2 hover:bg-white/5 hover:text-ink'
                      }`}
                    >
                      {activeItem && (
                        <span
                          className="absolute top-1/2 left-0 h-4 w-0.5 -translate-y-1/2 rounded-full bg-accent"
                          aria-hidden="true"
                        />
                      )}
                      <Icon
                        size={15}
                        strokeWidth={2}
                        aria-hidden="true"
                        className={activeItem ? 'text-accent-text' : 'text-ink-3'}
                      />
                      <span className="flex-1 text-left">{label}</span>
                      {badge > 0 && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            // #d03b3b a 10 px no llega a 4.5:1; este tono sí
                            color: '#f0a3a3',
                            backgroundColor: `${viz.status.critical}26`,
                          }}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Quién eres y con qué permisos: si no se ve, nadie se acuerda de
          que está mirando con la cuenta de otro. */}
      <div className="mx-3 mt-3 flex items-center gap-2.5 rounded-xl border border-line bg-white/4 px-3 py-2.5">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold"
          style={{ color: viz.series[1], backgroundColor: `${viz.series[1]}1f` }}
          aria-hidden="true"
        >
          {(user?.name ?? user?.username ?? '?').slice(0, 2).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[12px] font-medium text-ink">
            {user?.name ?? user?.username}
          </span>
          <span className="block truncate text-[10.5px] text-ink-3">
            {ROLE_LABEL[user?.role] ?? '—'}
          </span>
        </span>
        <button
          type="button"
          onClick={onSalir}
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
          className="shrink-0 cursor-pointer rounded-lg p-1.5 text-ink-3 transition-colors duration-150 hover:bg-white/8 hover:text-ink"
        >
          <LogOut size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="m-3 rounded-xl border border-line bg-white/4 p-3">
        <div className="flex items-center gap-2">
          <span
            className="size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: viz.status.good }}
            aria-hidden="true"
          />
          <p className="truncate text-[11px] font-medium text-ink-2">Conectado</p>
          <p className="ml-auto shrink-0 text-[11px] text-ink-3">{connection.uptime}</p>
        </div>
        <p className="mt-1 truncate font-mono text-[10.5px] text-ink-3">{connection.host}</p>

        <button
          type="button"
          onClick={onShowAccess}
          className="mt-2.5 flex w-full cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2 py-1.5 text-[11px] text-ink-2 transition-colors duration-150 hover:border-line-2 hover:bg-white/6 hover:text-ink"
        >
          <KeyRound size={12} aria-hidden="true" />
          Permisos necesarios
        </button>
      </div>
      </nav>
    </>
  )
}
