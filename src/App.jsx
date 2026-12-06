import { useCallback, useEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import Sidebar from './components/Sidebar.jsx'
import TopBar from './components/TopBar.jsx'
import AIPanel from './components/AIPanel.jsx'
import AccessRequirements from './components/AccessRequirements.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { ErrorState } from './components/states.jsx'
import Overview from './views/Overview.jsx'
import Live from './views/Live.jsx'
import Login, { ChangePassword } from './views/Login.jsx'
import Sessions from './views/Sessions.jsx'
import QueryProfiler from './views/QueryProfiler.jsx'
import Storage from './views/Storage.jsx'
import Incidents from './views/Incidents.jsx'
import Agents from './views/Agents.jsx'
import Notifications from './views/Notifications.jsx'
import Settings from './views/Settings.jsx'
import Users from './views/Users.jsx'
import { connections } from './data/mockData.js'
import { SESION_CAIDA, api } from './lib/api.js'
import { useAutosave } from './hooks/useAutosave.js'
import { useResource } from './hooks/useResource.js'
import { puedeConfigurar, puedeOperar } from './lib/roles.js'
import { DEFAULT_THRESHOLDS } from './lib/thresholds.js'

const META = {
  overview: { title: 'Centro de mando', range: true },
  live: { title: 'En vivo', subtitle: 'El stream corre solo mientras esta vista está abierta', range: false },
  sessions: { title: 'Sesiones y bloqueos', subtitle: 'Actividad en tiempo real', range: true },
  profiler: { title: 'Profiler de consultas', subtitle: 'Consultas lentas y búsqueda por patrón', range: true },
  storage: { title: 'Almacenamiento', subtitle: 'Volúmenes, tablespaces y crecimiento', range: true },
  incidents: { title: 'Historial de incidentes', subtitle: 'Qué pasó, cuánto duró y cuántas veces', range: false },
  agents: { title: 'Agentes de vigilancia', subtitle: 'Un agente por dominio, reportando en paralelo', range: false },
  notifications: { title: 'Notificaciones', subtitle: 'Canales, reglas de disparo y control de ruido', range: false },
  users: { title: 'Usuarios y roles', subtitle: 'Quién entra y qué puede hacer', range: false },
  settings: { title: 'Configuración', subtitle: 'Conexión, IA y umbrales', range: false },
}

/** Vistas que solo tienen sentido con permiso de configuración. */
const SOLO_ADMIN = new Set(['notifications', 'users'])

/** Identidad estable del contexto, para remontar el panel solo cuando cambia. */
function contextKey(ctx) {
  if (!ctx) return 'empty'
  if (ctx.kind === 'deadlock') return `deadlock-${ctx.session.id}`
  if (ctx.kind === 'slow-query') return `query-${ctx.query.pattern.slice(0, 40)}`
  if (ctx.kind === 'storage') return `storage-${ctx.engine}`
  if (ctx.kind === 'agents') return `agents-${ctx.only ?? 'all'}-${ctx.findings.length}`
  return 'health'
}

/* ---------------------------------------------------------------- */
/* Puerta                                                             */
/* ---------------------------------------------------------------- */

function Cargando() {
  return (
    <div className="flex h-full items-center justify-center">
      <LoaderCircle size={22} className="animate-spin text-ink-3" aria-hidden="true" />
      <span className="sr-only">Comprobando la sesión…</span>
    </div>
  )
}

/**
 * Antes de nada, quién eres.
 *
 * El resto de la aplicación vive dentro de `Shell`, que solo se monta con
 * sesión válida. Así ninguna vista llega a pedir datos sin estar
 * identificada: el backend respondería 401 a todas y la pantalla se llenaría
 * de errores que en realidad solo significan «todavía no has entrado».
 */
export default function App() {
  const sesion = useResource(api.session)
  const autenticado = sesion.data?.authenticated ?? false
  const user = sesion.data?.user ?? null

  const recargar = sesion.reload
  const estaba = useRef(false)

  useEffect(() => {
    estaba.current = autenticado
  }, [autenticado])

  useEffect(() => {
    /* Cualquier petición que reciba un 401 avisa por aquí: caducó la sesión,
       deshabilitaron la cuenta o reiniciaron el backend. */
    const alCaer = () => {
      if (estaba.current) recargar()
    }
    window.addEventListener(SESION_CAIDA, alCaer)
    return () => window.removeEventListener(SESION_CAIDA, alCaer)
  }, [recargar])

  const salir = useCallback(async () => {
    try {
      await api.logout()
    } finally {
      recargar()
    }
  }, [recargar])

  if (sesion.loading) return <Cargando />

  if (sesion.error && !sesion.data) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md">
          <ErrorState error={sesion.error} onRetry={recargar} />
        </div>
      </div>
    )
  }

  if (!autenticado) return <Login onEntrar={recargar} />

  if (user.mustChangePassword) {
    return <ChangePassword user={user} onListo={recargar} onSalir={salir} />
  }

  return <Shell user={user} onSalir={salir} />
}

/* ---------------------------------------------------------------- */
/* La aplicación, ya con sesión                                       */
/* ---------------------------------------------------------------- */

function Shell({ user, onSalir }) {
  const [view, setView] = useState('overview')
  const [range, setRange] = useState('1 h')
  const [connection, setConnection] = useState(connections[0])
  const [aiOpen, setAiOpen] = useState(false)
  const [aiContext, setAiContext] = useState(null)
  const [accessOpen, setAccessOpen] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [thresholds, setThresholds] = useState(DEFAULT_THRESHOLDS)

  const opera = puedeOperar(user)
  const configura = puedeConfigurar(user)

  /* Qué permite el backend. Se pide una vez: no cambia sin reiniciarlo. */
  const configRes = useResource(api.config)

  /* Las sesiones y las métricas las consumen varias zonas a la vez (barra
     lateral, Overview, su propia vista), así que se piden una sola vez aquí
     en lugar de tres veces por pantalla. */
  const sessionsRes = useResource(api.sessions, { pollMs: 10_000 })
  /* El rango entra en las dependencias: cambiarlo en la cabecera vuelve a
     pedir la serie, que es lo que ese selector llevaba sin hacer. */
  const metricsRes = useResource((s) => api.metrics(range, s), {
    pollMs: 15_000,
    deps: [range],
  })

  /* Solo para la insignia de la barra lateral: cuántos avisos no salieron.
     Un canal roto que nadie mira es peor que no tener canal. */
  const deliveriesRes = useResource(api.deliveries, { pollMs: 30_000 })

  const lockedCount = sessionsRes.data?.locked ?? 0
  const failedDeliveries = (deliveriesRes.data?.deliveries ?? []).filter(
    (d) => d.status === 'failed',
  ).length

  /* Los umbrales los manda el backend: son los mismos que usan los agentes
     para decidir qué es un hallazgo. Se siembran una vez y a partir de ahí
     manda la pantalla, que los devuelve al guardar. */
  const seeded = useRef(false)
  useEffect(() => {
    if (configRes.data?.thresholds && !seeded.current) {
      seeded.current = true
      setThresholds((t) => ({ ...t, ...configRes.data.thresholds }))
    }
  }, [configRes.data])

  const thresholdsSave = useAutosave(api.saveThresholds)
  const changeThresholds = useCallback(
    (next) => {
      setThresholds(next)
      thresholdsSave.push(next)
    },
    [thresholdsSave],
  )

  /* Un visor que llegue a una vista de administrador —con el enlace de un
     marcador, o porque le bajaron el rol con la pestaña abierta— cae en
     Overview en vez de chocar contra un 403. */
  const vistaReal = SOLO_ADMIN.has(view) && !configura ? 'overview' : view
  const meta = META[vistaReal]

  const analyze = useCallback((ctx) => {
    setAiContext(ctx)
    setAiOpen(true)
  }, [])

  const showAccess = useCallback(() => setAccessOpen(true), [])

  /* Cerrar una sesión es del backend: pide motivo, lo audita y luego se
     recarga la lista en vez de adivinar el resultado en el cliente. */
  const kill = useCallback(
    async (id, reason) => {
      await api.killSession(id, reason)
      await sessionsRes.reload()
    },
    [sessionsRes],
  )

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar
        view={vistaReal}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        onChange={(v) => {
          setView(v)
          setNavOpen(false)
        }}
        badges={{ sessions: lockedCount, notifications: failedDeliveries }}
        connection={connection}
        onConnectionChange={setConnection}
        onShowAccess={showAccess}
        user={user}
        onSalir={onSalir}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          title={meta.title}
          subtitle={meta.subtitle ?? connection.name}
          range={range}
          onRangeChange={setRange}
          showRange={meta.range}
          updatedAt={metricsRes.data?.current?.t ?? '—'}
          aiOpen={aiOpen}
          onToggleAI={() => setAiOpen((o) => !o)}
          onOpenNav={() => setNavOpen(true)}
          onRefresh={() => {
            metricsRes.reload()
            sessionsRes.reload()
          }}
        />

        <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
          {/* Un fallo en una vista no debe llevarse el dashboard entero */}
          <ErrorBoundary key={vistaReal}>
          {vistaReal === 'overview' && (
            <Overview
              metrics={metricsRes}
              sessionsRes={sessionsRes}
              onAnalyze={analyze}
              onNavigate={setView}
            />
          )}
          {vistaReal === 'live' && <Live />}
          {vistaReal === 'sessions' && (
            <Sessions
              resource={sessionsRes}
              /* Dos condiciones, y hacen falta las dos: que el backend
                 permita cerrar sesiones y que tu rol te deje hacerlo. */
              canKill={(configRes.data?.permissions?.killSession ?? false) && opera}
              onKill={kill}
              onAnalyze={analyze}
              onShowAccess={showAccess}
            />
          )}
          {vistaReal === 'profiler' && <QueryProfiler onAnalyze={analyze} />}
          {vistaReal === 'storage' && (
            <Storage
              engine={connection.engine}
              thresholds={thresholds}
              onAnalyze={analyze}
              onNavigate={setView}
            />
          )}
          {vistaReal === 'agents' && <Agents onAnalyze={analyze} user={user} />}
          {vistaReal === 'incidents' && <Incidents onAnalyze={analyze} />}
          {vistaReal === 'notifications' && <Notifications />}
          {vistaReal === 'users' && <Users yo={user} />}
          {vistaReal === 'settings' && (
            <Settings
              connection={connection}
              thresholds={thresholds}
              onThresholdsChange={changeThresholds}
              thresholdsSave={thresholdsSave}
              onShowAccess={showAccess}
              onNavigate={setView}
              backend={configRes}
              user={user}
            />
          )}
          </ErrorBoundary>
        </main>
      </div>

      {/* La key remonta el panel con cada contexto nuevo: prompt y resultado limpios */}
      <AIPanel
        key={contextKey(aiContext)}
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        context={aiContext}
        user={user}
      />

      {accessOpen && (
        <AccessRequirements
          engine={connection.engine}
          onClose={() => setAccessOpen(false)}
        />
      )}
    </div>
  )
}
