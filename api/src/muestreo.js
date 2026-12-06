import { config } from './config.js'
import { guardarMuestra, purgar, ultimaMuestraGuardada } from './lib/historia.js'

/**
 * Muestreo de métricas, en el backend y a cadencia fija.
 *
 * Antes la serie la construía `driver.metrics()` como efecto de lado de
 * cada petición: era **el navegador** quien marcaba el ritmo. Eso tenía dos
 * consecuencias feas. Cerrar la pestaña cortaba la serie, y con dos
 * consumidores a la vez (la interfaz y el vigía de rendimiento) los deltas
 * de `pg_stat_statements` se repartían entre ambos y salían a medias.
 *
 * Ahora hay **un solo muestreador**, aquí, y es el único que llama al
 * driver. La interfaz y los agentes leen lo que este guardó.
 */

let ultimo = null
let ultimoIntentoTs = null
let timer = null
let purga = null

/**
 * Cuándo se intentó muestrear por última vez, haya salido bien o no.
 *
 * Es distinto de `ultimaMuestra()`, y la diferencia es el motivo de que
 * exista: si la base está caída, los intentos siguen y esto se actualiza,
 * mientras que la última muestra se queda vieja. Así el latido distingue
 * «la base no responde» —que Sentinel sabe avisar— de «el bucle se paró»,
 * que es lo que nadie avisaría.
 */
export function ultimoIntento() {
  return ultimoIntentoTs
}

/** El punto más reciente. Lo usan `/api/metrics` y el vigía de rendimiento. */
export function ultimaMuestra() {
  return ultimo
}

async function tomar(driver) {
  const { current, notes } = await driver.metrics()
  const punto = { ...current, ts: Date.now() }
  guardarMuestra(punto)
  ultimo = { ...punto, notes }
  return ultimo
}

export async function iniciarMuestreo(driver, { log } = {}) {
  /* Arrancar con el último punto guardado evita que, tras un reinicio, la
     interfaz enseñe «—» en todos los indicadores hasta el primer muestreo. */
  try {
    ultimo = ultimaMuestraGuardada()
  } catch {
    ultimo = null
  }

  const cada = Math.max(5, config.sampleSeconds) * 1000

  const tick = async () => {
    ultimoIntentoTs = Date.now()
    try {
      await tomar(driver)
    } catch (err) {
      /* Que falle un muestreo no puede tumbar el intervalo: la base puede
         estar reiniciándose y hay que seguir intentándolo. */
      log?.warn(`muestreo fallido: ${err.message}`)
    }
  }

  await tick()
  timer = setInterval(tick, cada)

  try {
    purgar()
  } catch (err) {
    log?.warn(`no se pudo purgar el histórico: ${err.message}`)
  }
  purga = setInterval(() => {
    try {
      purgar()
    } catch (err) {
      log?.warn(`no se pudo purgar el histórico: ${err.message}`)
    }
  }, 86_400_000)
  purga.unref?.()

  log?.info(`muestreo cada ${cada / 1000} s · histórico en SQLite`)
}

export function detenerMuestreo() {
  if (timer) clearInterval(timer)
  if (purga) clearInterval(purga)
  timer = null
  purga = null
}
