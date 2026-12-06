/**
 * Horas en la zona de quien mira, no en la del servidor.
 *
 * El backend manda todo en ISO con zona. Si formateara él, un contenedor en
 * UTC y un navegador en Santiago mostrarían la misma marca con tres horas de
 * diferencia — y, peor, dos marcas del mismo incidente podrían discrepar
 * entre sí dentro de la misma tarjeta. Formatea el cliente, siempre.
 */

function parse(iso) {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

/** `2026-10-26T01:33:38.000Z` → `22:33` en la zona del navegador. */
export function horaLocal(iso) {
  const d = parse(iso)
  return d ? d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
}

/** Igual, con segundos: para «última pasada», donde el segundo importa. */
export function horaSegLocal(iso) {
  const d = parse(iso)
  return d ? d.toLocaleTimeString('es-CL', { hour12: false }) : '—'
}
