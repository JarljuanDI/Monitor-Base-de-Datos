/**
 * Umbrales de alerta, compartidos.
 *
 * Vivían a fuego dentro de la vista de Almacenamiento, así que cambiarlos en
 * Configuración no hacía nada. Ahora son una sola fuente: Configuración los
 * edita y las vistas los consumen.
 */

export const DEFAULT_THRESHOLDS = {
  cpu: 80,
  latency: 120,
  locks: 30,
  storage: 85,
  fra: 75,
}

export const THRESHOLD_FIELDS = [
  {
    key: 'cpu',
    label: 'CPU',
    unit: '%',
    min: 50,
    max: 100,
    hint: 'Uso sostenido del host.',
  },
  {
    key: 'latency',
    label: 'Latencia media',
    unit: ' ms',
    min: 20,
    max: 500,
    hint: 'Tiempo medio de respuesta por consulta.',
  },
  {
    key: 'locks',
    label: 'Espera de lock',
    unit: ' s',
    min: 5,
    max: 120,
    hint: 'Cuánto puede esperar una sesión antes de considerarse bloqueada.',
  },
  {
    key: 'storage',
    label: 'Tablespaces y volúmenes',
    unit: '%',
    min: 50,
    max: 100,
    hint: 'Ocupación a partir de la cual un tablespace o volumen pide atención.',
  },
  {
    key: 'fra',
    label: 'Fast Recovery Area',
    unit: '%',
    min: 40,
    max: 95,
    hint: 'Más bajo que el resto a propósito: cuando la FRA se llena, Oracle deja de archivar y la base se detiene.',
  },
]

/**
 * Nivel de estado de una ocupación porcentual frente a su umbral.
 * El umbral marca «atención»; diez puntos más arriba, «crítico»; diez por
 * debajo, «degradado».
 */
export function levelForPct(pct, limit) {
  if (pct >= limit + 10) return 'critical'
  if (pct >= limit) return 'warning'
  if (pct >= limit - 10) return 'serious'
  return 'good'
}
