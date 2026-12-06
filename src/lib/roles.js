/**
 * Los mismos tres roles que aplica el backend.
 *
 * Esto es **cortesía, no seguridad**: sirve para no ofrecer botones que van
 * a devolver 403. Quien quiera saltárselo solo tiene que abrir la consola
 * del navegador — y se topará con el control de verdad, que está en
 * `api/src/auth.js`.
 */

const RANK = { viewer: 1, operator: 2, admin: 3 }

export const ROLE_LABEL = {
  viewer: 'Visor',
  operator: 'Operador',
  admin: 'Administrador',
}

export const ROLE_HINT = {
  viewer: 'Solo mira. No puede actuar sobre la base ni cambiar nada.',
  operator:
    'Mira y actúa: cierra sesiones, pausa vigías, prueba canales y pide diagnósticos.',
  admin: 'Todo lo anterior, más canales, secretos, umbrales y usuarios.',
}

export function tieneRol(user, minimo) {
  return (RANK[user?.role] ?? 0) >= (RANK[minimo] ?? 99)
}

/** Puede actuar sobre la base monitoreada. */
export const puedeOperar = (user) => tieneRol(user, 'operator')

/** Puede cambiar la configuración del sistema. */
export const puedeConfigurar = (user) => tieneRol(user, 'admin')

/** Texto para el `title` de un control apagado por rol. */
export function motivoBloqueo(user, minimo) {
  return `Hace falta el rol de ${ROLE_LABEL[minimo]}; el tuyo es ${ROLE_LABEL[user?.role] ?? '—'}`
}
