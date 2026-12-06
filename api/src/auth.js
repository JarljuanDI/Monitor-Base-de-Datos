import { config } from './config.js'
import { parseCookies } from './lib/cookies.js'
import { destroySession, touchSession } from './lib/sessions.js'
import { findById } from './lib/users.js'

/**
 * Quién eres y qué puedes.
 *
 * Tres roles, en orden: **visor** mira, **operador** además actúa sobre la
 * base (cerrar una sesión, pausar un vigía, probar un canal, pedir un
 * diagnóstico) y **administrador** además configura (canales, secretos,
 * umbrales, usuarios y auditoría).
 *
 * El corte entre operador y administrador no es jerárquico porque sí: quien
 * está de guardia a las tres de la mañana necesita matar una transacción
 * colgada, y para eso no hace falta darle la contraseña del SMTP ni la
 * capacidad de crear usuarios.
 *
 * El control vive **aquí, en el servidor**. Lo que la interfaz esconde o
 * deshabilita es cortesía para no ofrecer botones que van a fallar; no es la
 * barrera. La barrera es esta.
 */

const RANK = { viewer: 1, operator: 2, admin: 3 }

/** Rutas a las que se llega sin sesión. Todo lo demás exige identificarse. */
const PUBLICAS = new Set([
  'POST /api/auth/login',
  'GET /api/auth/session',
  'POST /api/auth/logout',
  /* El healthcheck de Docker no tiene credenciales ni debe tenerlas. Por eso
     `/api/ping` no cuenta nada: solo que el proceso responde. */
  'GET /api/ping',
])

/** Lo único que se puede hacer con el cambio de contraseña pendiente. */
const CAMBIO_PENDIENTE = new Set([
  'POST /api/auth/password',
  'POST /api/auth/logout',
  'GET /api/auth/session',
])

export function tieneRol(user, minimo) {
  return (RANK[user?.role] ?? 0) >= (RANK[minimo] ?? 99)
}

/**
 * Guardia de ruta. Se usa como `preHandler`, después de que el hook global
 * haya resuelto la sesión.
 */
export function requireRole(minimo) {
  return async (request, reply) => {
    if (tieneRol(request.user, minimo)) return
    return reply.code(403).send({
      error: 'tu rol no permite esta acción',
      need: minimo,
      role: request.user?.role ?? null,
    })
  }
}

/**
 * Se instala en la instancia raíz, no como plugin encapsulado: un hook
 * registrado dentro de `register()` solo vería las rutas de ese hijo, y
 * una ruta sin vigilancia es exactamente el agujero que esto viene a tapar.
 */
export function installAuth(app) {
  app.decorateRequest('user', null)
  app.decorateRequest('sessionToken', null)

  app.addHook('onRequest', async (request, reply) => {
    const clave = `${request.method} ${request.url.split('?')[0]}`
    const publica = PUBLICAS.has(clave)

    /* La sesión se resuelve SIEMPRE, también en las rutas públicas. Saltar
       este trozo para ellas parece un atajo razonable y no lo es: dejaba a
       `/auth/session` contestando «no autenticado» a quien sí lo estaba, y
       a `/auth/logout` sin el token que tiene que revocar — es decir,
       cerrando sesión solo de boquilla. Lo que distingue a una ruta pública
       no es que no se mire quién llama, sino que no se le exija. */
    const token = parseCookies(request.headers.cookie)[config.auth.cookieName]
    const session = touchSession(token)

    if (session) {
      const user = await findById(session.userId)
      /* Al usuario pudieron borrarlo o deshabilitarlo con la sesión abierta.
         Se comprueba en cada petición, no solo al entrar. */
      if (user && !user.disabled) {
        request.user = user
        request.sessionToken = token
      } else {
        destroySession(token)
        if (!publica) {
          return reply.code(401).send({ error: 'la cuenta ya no está activa', login: true })
        }
      }
    }

    if (publica) return

    if (!request.user) {
      return reply.code(401).send({ error: 'no autenticado', login: true })
    }

    /* Con una contraseña puesta por otra persona (el admin inicial, o un
       restablecimiento) no se hace nada más hasta cambiarla. Si esto fuera
       solo una pantalla del navegador, bastaría con no abrirla. */
    if (request.user.mustChangePassword && !CAMBIO_PENDIENTE.has(clave)) {
      return reply.code(403).send({
        error: 'tienes que cambiar tu contraseña antes de seguir',
        mustChangePassword: true,
      })
    }
  })
}
