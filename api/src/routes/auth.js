import { config } from '../config.js'
import { requireRole } from '../auth.js'
import { record } from '../lib/audit.js'
import { clearCookie, serializeCookie } from '../lib/cookies.js'
import {
  countSessions,
  createSession,
  destroySession,
  destroyUserSessions,
} from '../lib/sessions.js'
import { dummyVerify, verifyPassword } from '../lib/password.js'
import {
  ROLES,
  createUser,
  deleteUser,
  findByUsername,
  listUsers,
  markLogin,
  publicUser,
  setPassword,
  updateUser,
} from '../lib/users.js'

/* ------------------------------------------------------------------ */
/* Freno a la fuerza bruta                                              */
/* ------------------------------------------------------------------ */

const BLOQUEO_MS = 15 * 60_000
const VENTANA_MS = 15 * 60_000

/**
 * Dos contadores con umbrales muy distintos, y es lo importante de aquí.
 *
 * Por **usuario**, 5: protege la cuenta concreta a la que alguien apunta.
 *
 * Por **IP**, 30: si fueran 5, media empresa detrás del mismo NAT se queda
 * fuera porque un compañero se equivocó cinco veces con *otra* cuenta. Con
 * 30 sigue parando a quien rocía contraseñas contra muchos usuarios desde un
 * sitio, que es lo que el contador por IP viene a detectar.
 *
 * El bloqueo siempre caduca. Uno permanente convierte cualquier intento
 * ajeno en una forma de dejarte sin entrar a ti.
 */
const LIMITE = { u: 5, ip: 30 }

const fallos = new Map()

const limiteDe = (clave) => LIMITE[clave.split(':')[0]] ?? 5
function estado(clave) {
  const e = fallos.get(clave)
  if (!e) return null
  const now = Date.now()
  if (e.until && e.until > now) return { bloqueado: true, segundos: Math.ceil((e.until - now) / 1000) }
  if (now - e.desde > VENTANA_MS) {
    fallos.delete(clave)
    return null
  }
  return { bloqueado: false, fallos: e.n }
}

function bloqueado(claves) {
  for (const c of claves) {
    const e = estado(c)
    if (e?.bloqueado) return e
  }
  return null
}

function anotarFallo(claves) {
  const now = Date.now()
  for (const c of claves) {
    const e = fallos.get(c) ?? { n: 0, desde: now, until: 0 }
    if (now - e.desde > VENTANA_MS) {
      e.n = 0
      e.desde = now
    }
    e.n += 1
    if (e.n >= limiteDe(c)) e.until = now + BLOQUEO_MS
    fallos.set(c, e)
  }
}

function limpiarFallos(claves) {
  for (const c of claves) fallos.delete(c)
}

/* ------------------------------------------------------------------ */

export default async function authRoutes(app) {
  const cookieOpts = { secure: config.auth.cookieSecure }

  app.post('/api/auth/login', async (request, reply) => {
    const username = String(request.body?.username ?? '').trim().toLowerCase()
    const password = String(request.body?.password ?? '')

    if (!username || !password) {
      return reply.code(400).send({ error: 'faltan usuario o contraseña' })
    }

    const claves = [`u:${username}`, `ip:${request.ip}`]
    const freno = bloqueado(claves)
    if (freno) {
      await record({ action: 'login', username, result: 'throttled', ip: request.ip })
      return reply.code(429).send({
        error: `demasiados intentos fallidos. Vuelve a probar en ${Math.ceil(freno.segundos / 60)} min`,
      })
    }

    const user = await findByUsername(username)

    /* Un usuario que no existe cuesta lo mismo que uno que sí: si no, los
       tiempos de respuesta dibujan la lista de cuentas del sistema. */
    const ok = user && !user.disabled ? await verifyPassword(password, user.password) : await dummyVerify()

    if (!ok) {
      anotarFallo(claves)
      await record({
        action: 'login',
        username,
        result: 'failed',
        /* Por qué falló se queda en la auditoría, nunca en la respuesta:
           «ese usuario no existe» es media contraseña regalada. */
        motivo: !user ? 'usuario inexistente' : user.disabled ? 'cuenta deshabilitada' : 'contraseña incorrecta',
        ip: request.ip,
      })
      return reply.code(401).send({ error: 'usuario o contraseña incorrectos' })
    }

    limpiarFallos(claves)
    const token = createSession(user, { ip: request.ip, userAgent: request.headers['user-agent'] })
    await markLogin(user.id)
    await record({ action: 'login', username, role: user.role, result: 'ok', ip: request.ip })

    reply.header(
      'Set-Cookie',
      serializeCookie(config.auth.cookieName, token, {
        ...cookieOpts,
        maxAge: config.auth.maxHours * 3600,
      }),
    )
    return { user: publicUser(user) }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.sessionToken
    if (token) destroySession(token)
    if (request.user) {
      await record({ action: 'logout', username: request.user.username, ip: request.ip })
    }
    reply.header('Set-Cookie', clearCookie(config.auth.cookieName, cookieOpts))
    return { ok: true }
  })

  /**
   * Sin sesión responde 200 con `authenticated: false`, no 401: es la
   * primera llamada de la aplicación y un 401 de rutina llena la consola de
   * errores rojos que no lo son.
   */
  app.get('/api/auth/session', async (request) => {
    if (!request.user) return { authenticated: false }
    return { authenticated: true, user: publicUser(request.user) }
  })

  app.post('/api/auth/password', async (request, reply) => {
    const actual = String(request.body?.current ?? '')
    const nueva = String(request.body?.next ?? '')

    const ok = await verifyPassword(actual, request.user.password)
    if (!ok) {
      await record({ action: 'password_change', username: request.user.username, result: 'failed', ip: request.ip })
      return reply.code(403).send({ error: 'la contraseña actual no es correcta' })
    }
    if (nueva === actual) {
      return reply.code(400).send({ error: 'la contraseña nueva es igual a la actual' })
    }

    const res = await setPassword(request.user.id, nueva)
    if (res.error) return reply.code(400).send({ error: res.error })

    /* Se cierran las demás sesiones y se deja viva la de quien la cambió:
       cambiar la contraseña suele ser la reacción a creer que alguien más
       la tiene. */
    destroyUserSessions(request.user.id)
    const token = createSession(request.user, { ip: request.ip, userAgent: request.headers['user-agent'] })
    reply.header(
      'Set-Cookie',
      serializeCookie(config.auth.cookieName, token, {
        ...cookieOpts,
        maxAge: config.auth.maxHours * 3600,
      }),
    )

    await record({ action: 'password_change', username: request.user.username, result: 'ok', ip: request.ip })
    return { ok: true, user: res.user }
  })

  /* ---------------------------------------------------------------- */
  /* Usuarios — solo administradores                                    */
  /* ---------------------------------------------------------------- */

  const soloAdmin = { preHandler: requireRole('admin') }

  app.get('/api/users', soloAdmin, async () => ({
    users: await listUsers(),
    roles: ROLES,
    sesionesAbiertas: countSessions(),
  }))

  app.post('/api/users', soloAdmin, async (request, reply) => {
    const res = await createUser({
      username: request.body?.username,
      name: request.body?.name,
      role: request.body?.role,
      password: request.body?.password,
    })
    if (res.error) return reply.code(400).send({ error: res.error })

    await record({
      action: 'user_create',
      by: request.user.username,
      username: res.user.username,
      role: res.user.role,
      ip: request.ip,
    })
    return res
  })

  app.put('/api/users/:id', soloAdmin, async (request, reply) => {
    const { id } = request.params

    /* Quitarse a uno mismo el rol de administrador deja la pantalla de
       usuarios inaccesible para quien la está mirando. Se bloquea antes de
       llegar a la barandilla del «último admin», que da otro mensaje. */
    if (id === request.user.id && request.body?.role && request.body.role !== 'admin') {
      return reply.code(400).send({ error: 'no puedes quitarte a ti mismo el rol de administrador' })
    }
    if (id === request.user.id && request.body?.disabled) {
      return reply.code(400).send({ error: 'no puedes deshabilitar tu propia cuenta' })
    }

    let res
    try {
      res = await updateUser(id, request.body ?? {})
    } catch (err) {
      return reply.code(err.code === 'LAST_ADMIN' ? 409 : 500).send({ error: err.message })
    }
    if (res.error) return reply.code(res.error === 'usuario desconocido' ? 404 : 400).send(res)

    /* Un cambio de rol o una baja tienen que valer ya, no cuando caduque la
       sesión de esa persona. */
    if (request.body?.role !== undefined || request.body?.disabled !== undefined) {
      destroyUserSessions(id)
    }

    await record({
      action: 'user_update',
      by: request.user.username,
      username: res.user.username,
      cambios: Object.keys(request.body ?? {}),
      ip: request.ip,
    })
    return res
  })

  app.put('/api/users/:id/password', soloAdmin, async (request, reply) => {
    const res = await setPassword(request.params.id, String(request.body?.password ?? ''), {
      /* La puso otra persona, así que su dueño tiene que cambiarla al entrar. */
      forzarCambio: true,
    })
    if (res.error) return reply.code(res.error === 'usuario desconocido' ? 404 : 400).send(res)

    destroyUserSessions(request.params.id)
    await record({
      action: 'user_password_reset',
      by: request.user.username,
      username: res.user.username,
      ip: request.ip,
    })
    return res
  })

  app.delete('/api/users/:id', soloAdmin, async (request, reply) => {
    if (request.params.id === request.user.id) {
      return reply.code(400).send({ error: 'no puedes borrar tu propia cuenta' })
    }

    let res
    try {
      res = await deleteUser(request.params.id)
    } catch (err) {
      return reply.code(err.code === 'LAST_ADMIN' ? 409 : 500).send({ error: err.message })
    }
    if (res.error) return reply.code(404).send(res)

    destroyUserSessions(request.params.id)
    await record({
      action: 'user_delete',
      by: request.user.username,
      username: res.username,
      ip: request.ip,
    })
    return res
  })
}
