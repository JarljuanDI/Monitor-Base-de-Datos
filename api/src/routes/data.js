import { publicConfig } from '../config.js'
import { incidentes, resumenIncidentes, serie } from '../lib/historia.js'
import { ventana } from '../lib/rango.js'
import { ultimaMuestra } from '../muestreo.js'
import { getThresholds } from '../lib/store.js'

/** Rutas de solo lectura: lo que la interfaz pinta. */
export default async function dataRoutes(app, { driver }) {
  /**
   * Sonda de vida para Docker. Sin sesión a propósito: el orquestador no
   * tiene credenciales y no debería tenerlas.
   *
   * Responde «el proceso está en pie» y nada más. `/api/health`, que sí
   * dice con qué motor habla y si tiene pg_stat_statements, sigue exigiendo
   * sesión: eso es información sobre la infraestructura, no un latido.
   */
  app.get('/api/ping', async () => ({ ok: true }))
  app.get('/api/config', async () => ({
    ...publicConfig(),
    thresholds: await getThresholds(),
  }))

  app.get('/api/health', async () => {
    const health = await driver.health()
    return { ...health, uptime: Math.round(process.uptime()) }
  })

  /**
   * La serie sale del histórico, no de lo que lleve en memoria el proceso.
   * Por eso el selector de rango de la cabecera por fin significa algo: a
   * «24 h» se piden 24 horas de verdad, aunque el backend lleve diez
   * minutos en pie.
   */
  app.get('/api/metrics', async (request) => {
    const { desde, hasta, rango } = ventana(request.query.range)
    const { puntos, cuboMs } = serie({ desde, hasta })
    const { notes, ...current } = ultimaMuestra() ?? {}

    return {
      series: puntos,
      current: Object.keys(current).length ? current : null,
      range: rango,
      /* Cuánto abarca cada punto tras agrupar. La interfaz lo dice en voz
         alta: una media de cinco minutos no es una lectura instantánea. */
      bucketMs: cuboMs,
      notes,
    }
  })

  /**
   * Incidentes: los hallazgos de los agentes vistos como algo que se abre,
   * dura y se cierra, en vez de como líneas sueltas de un registro.
   */
  app.get('/api/incidents', async (request) => {
    const { desde, hasta, rango } = ventana(request.query.range, '24h')
    const soloAbiertos = request.query.open === 'true'
    return {
      incidents: incidentes({ desde, hasta, soloAbiertos }),
      summary: resumenIncidentes({ desde, hasta }),
      range: rango,
    }
  })

  app.get('/api/sessions', async () => {
    const sessions = await driver.sessions()
    return {
      sessions,
      locked: sessions.filter((s) => s.state === 'Locked').length,
    }
  })

  app.get('/api/slow-queries', async () => {
    const queries = await driver.slowQueries()
    return { queries }
  })

  app.get('/api/storage', async () => driver.storage())
}
