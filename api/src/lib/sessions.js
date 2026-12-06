import { randomBytes } from 'node:crypto'

import { config } from '../config.js'

/**
 * Sesiones en memoria.
 *
 * El token es opaco y aleatorio, no un JWT: con un solo servidor, guardar el
 * estado aquí sale más barato y, sobre todo, **se puede revocar**. Un JWT
 * firmado sigue siendo válido hasta que caduca aunque deshabilites al
 * usuario, y para una herramienta que cierra sesiones de producción eso no
 * sirve.
 *
 * Que vivan en memoria significa que un reinicio del backend echa a todos.
 * Para un monitor interno es una propiedad, no un defecto: tras actualizar,
 * todo el mundo vuelve a identificarse.
 */

const sessions = new Map()

const IDLE_MS = () => config.auth.idleMinutes * 60_000
const MAX_MS = () => config.auth.maxHours * 3_600_000

export function createSession(user, { ip, userAgent } = {}) {
  /* 32 bytes de entropía. El token nunca se registra en los logs ni se
     devuelve en el cuerpo: viaja solo en la cookie httpOnly. */
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  sessions.set(token, {
    userId: user.id,
    username: user.username,
    createdAt: now,
    lastSeen: now,
    ip,
    userAgent: String(userAgent ?? '').slice(0, 200),
  })
  return token
}

/** Devuelve la sesión y le refresca la actividad, o null si ya no vale. */
export function touchSession(token) {
  if (!token) return null
  const s = sessions.get(token)
  if (!s) return null

  const now = Date.now()
  if (now - s.lastSeen > IDLE_MS() || now - s.createdAt > MAX_MS()) {
    sessions.delete(token)
    return null
  }

  s.lastSeen = now
  return s
}

export function destroySession(token) {
  if (token) sessions.delete(token)
}

/**
 * Echa todas las sesiones de un usuario. Se llama al cambiar su contraseña,
 * su rol o al deshabilitarlo: si no, el cambio no surte efecto hasta que a
 * esa persona le caduque la sesión, que es precisamente cuando no quieres
 * esperar.
 */
export function destroyUserSessions(userId) {
  let n = 0
  for (const [token, s] of sessions) {
    if (s.userId === userId) {
      sessions.delete(token)
      n++
    }
  }
  return n
}

export function countSessions() {
  return sessions.size
}

/** Barrido periódico: sin esto, las sesiones muertas se acumulan en el Map. */
let barrido = null

export function startSessionSweeper() {
  if (barrido) return
  barrido = setInterval(() => {
    const now = Date.now()
    for (const [token, s] of sessions) {
      if (now - s.lastSeen > IDLE_MS() || now - s.createdAt > MAX_MS()) {
        sessions.delete(token)
      }
    }
  }, 300_000)
  barrido.unref?.()
}

export function stopSessionSweeper() {
  if (barrido) clearInterval(barrido)
  barrido = null
}
