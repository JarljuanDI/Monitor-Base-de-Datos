import { config } from './config.js'
import { listAgents } from './agents/index.js'
import { ultimoIntento } from './muestreo.js'

/**
 * El latido: la única alerta que Sentinel no puede dar por sí mismo.
 *
 * Todo lo demás lo avisa él. Pero si se cae, se queda colgado o se apaga el
 * servidor, deja de avisar — y **la ausencia de alertas se parece
 * muchísimo a que todo va bien**. Se puede pasar un fin de semana tranquilo
 * mientras la base arde.
 *
 * La solución no puede vivir aquí dentro, porque lo que falla es
 * justamente esto. Vive fuera: cada poco tiempo Sentinel llama a un
 * servicio externo —Healthchecks.io, Cronitor, uno propio— y es ese
 * servicio quien grita cuando las llamadas dejan de llegar. Un vigilante al
 * que se vigila desde fuera.
 *
 * Se distinguen tres situaciones, y la tercera es la que engaña:
 *
 * | Lo que llega | Qué significa |
 * |---|---|
 * | Latido normal | El bucle de monitoreo gira |
 * | Latido de fallo | El proceso vive pero el bucle se paró |
 * | Nada | El proceso murió, se colgó, o cayó el servidor |
 *
 * Esa de en medio es la importante. Un proceso vivo con el temporizador
 * muerto responde a `/api/ping`, sale «healthy» en Docker y no vigila nada.
 * Por eso el latido no mira si el proceso respira, sino si el muestreador
 * **siguió intentándolo**.
 *
 * Que la base esté caída NO apaga el latido: eso es un incidente que
 * Sentinel sabe avisar por sus canales normales. Aquí solo se informa.
 */

/** Cuántos ciclos de muestreo pueden perderse antes de considerarlo parado. */
const CICLOS_DE_GRACIA = 4

/**
 * Decide el estado a partir de cuándo fue el último intento de muestreo.
 *
 * Es función pura para poder probarla: la alternativa sería esperar cuatro
 * minutos con un cronómetro cada vez que se toca esto.
 *
 * @returns {'ok'|'atascado'|'arrancando'}
 */
export function estadoLatido({ ultimoIntentoTs, intervaloMs, ahora = Date.now() }) {
  if (!ultimoIntentoTs) return 'arrancando'
  const limite = intervaloMs * CICLOS_DE_GRACIA
  return ahora - ultimoIntentoTs > limite ? 'atascado' : 'ok'
}

/**
 * Qué se le cuenta al servicio externo.
 *
 * Healthchecks.io y similares guardan el cuerpo de cada latido, así que
 * cuando salte la alarma lo último que se supo está ahí, sin tener que
 * entrar al servidor caído a leer logs.
 */
export function cuerpoLatido({ estado, ultimoIntentoTs, agentes = [], ahora = Date.now() }) {
  const vigilando = agentes.filter((a) => a.running)
  const fallando = agentes.filter((a) => a.running && a.lastError)

  return {
    estado,
    instancia: process.env.INSTANCE_NAME || null,
    motor: config.driver,
    segundosDesdeElUltimoMuestreo: ultimoIntentoTs
      ? Math.round((ahora - ultimoIntentoTs) / 1000)
      : null,
    agentesVigilando: `${vigilando.length} de ${agentes.length}`,
    /* Un agente que falla no apaga el latido —Sentinel sigue vivo y sabe
       avisarlo— pero viaja aquí para que quien reciba la alarma tenga
       contexto antes de conectarse. */
    agentesConError: fallando.map((a) => ({ id: a.id, error: a.lastError })),
    enPieDesde: Math.round(process.uptime()),
    at: new Date(ahora).toISOString(),
  }
}

/**
 * A dónde se llama según el estado.
 *
 * Convención de Healthchecks.io, que también entienden Cronitor y los
 * montajes propios: la URL tal cual significa «todo bien», y con /fail
 * detrás, «esto está mal». Un receptor que no conozca la convención
 * recibirá igualmente el POST con el estado dentro del cuerpo.
 */
export function urlDelLatido(base, estado) {
  const limpia = String(base).replace(/\/+$/, '')
  return estado === 'atascado' ? `${limpia}/fail` : base
}

/* ------------------------------------------------------------------ */

let timer = null
let ultimoOk = null
let ultimoError = null

export function estadoActual() {
  return {
    configurado: Boolean(config.heartbeat.url),
    cadaSegundos: config.heartbeat.seconds,
    /* El destino se enseña sin la ruta: la URL de Healthchecks lleva un
       UUID que es la credencial, y quien la tenga puede silenciar la
       alarma. */
    destino: destinoVisible(config.heartbeat.url),
    ultimoOk,
    ultimoError,
  }
}

function destinoVisible(url) {
  if (!url) return null
  try {
    return new URL(url).host
  } catch {
    return 'destino inválido'
  }
}

async function latir() {
  const base = config.heartbeat.url
  if (!base) return

  const estado = estadoLatido({
    ultimoIntentoTs: ultimoIntento(),
    intervaloMs: Math.max(5, config.sampleSeconds) * 1000,
  })

  let agentes = []
  try {
    agentes = listAgents()
  } catch {
    /* Si ni siquiera se pueden listar los agentes, el latido sigue
       saliendo: justamente eso es lo que hay que contar. */
  }

  const cuerpo = cuerpoLatido({ estado, ultimoIntentoTs: ultimoIntento(), agentes })

  const url = urlDelLatido(base, estado)

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    ultimoOk = new Date().toISOString()
    ultimoError = null
  } catch (err) {
    /* Que no se pueda avisar hacia fuera no puede tumbar nada de aquí
       dentro: se registra y se reintenta en el siguiente ciclo. */
    ultimoError = {
      at: new Date().toISOString(),
      detail: err.cause?.code ? `${err.message} · ${err.cause.code}` : err.message,
    }
  }
}

export function iniciarLatido({ log } = {}) {
  if (!config.heartbeat.url) {
    log?.warn(
      'HEARTBEAT_URL sin definir: si Sentinel se cae, nadie se enterará. ' +
        'Ver «Nadie vigila al vigilante» en el README.',
    )
    return
  }

  const cada = Math.max(30, config.heartbeat.seconds) * 1000
  latir()
  timer = setInterval(latir, cada)
  timer.unref?.()
  log?.info(`latido cada ${cada / 1000} s hacia ${destinoVisible(config.heartbeat.url)}`)
}

export function detenerLatido() {
  if (timer) clearInterval(timer)
  timer = null
}
