/**
 * Rangos de tiempo, en un solo sitio.
 *
 * La interfaz manda lo que tiene escrito en sus botones («1 h», «24 h»), y
 * aquí se traduce. Aceptar las dos formas —con espacio y sin él— evita que
 * un cambio de maquetación rompa las gráficas en silencio.
 */

const RANGOS = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
}

export const RANGOS_VALIDOS = Object.keys(RANGOS)

/** @returns {{desde: number, hasta: number, ms: number, rango: string}} */
export function ventana(valor, porDefecto = '1h') {
  const clave = String(valor ?? '')
    .replace(/\s+/g, '')
    .toLowerCase()
  const ms = RANGOS[clave] ?? RANGOS[porDefecto]
  const hasta = Date.now()
  return { desde: hasta - ms, hasta, ms, rango: RANGOS[clave] ? clave : porDefecto }
}
