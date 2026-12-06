/**
 * Cliente del backend.
 *
 * Siempre rutas relativas: en desarrollo las resuelve el proxy de Vite y en
 * producción nginx. No hay una URL distinta por ambiente, así que tampoco hay
 * nada que configurar en la interfaz.
 */

const BASE = '/api'

/**
 * Aviso de que la sesión se acabó.
 *
 * Cualquier petición puede encontrarse con un 401: caducó la sesión, un
 * administrador deshabilitó la cuenta, o reiniciaron el backend. En vez de
 * que cada vista lo resuelva por su cuenta, se avisa una vez y App vuelve a
 * preguntar quién eres — que acabará enseñando la pantalla de acceso.
 */
export const SESION_CAIDA = 'sentinel:sesion-caida'

export class ApiError extends Error {
  constructor(message, { status, hint, blockedBy, need, mustChangePassword } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.hint = hint
    this.blockedBy = blockedBy
    /** Rol que hacía falta, cuando el backend devuelve 403. */
    this.need = need
    this.mustChangePassword = mustChangePassword
  }
}

async function request(path, { method = 'GET', body, signal } = {}) {
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      /* La cookie de sesión va sola al ser el mismo origen, pero dejarlo
         escrito evita sorpresas si algún día el backend se separa. */
      credentials: 'same-origin',
      signal,
    })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    throw new ApiError('No se pudo conectar con el backend', { status: 0 })
  }

  const text = await res.text()
  let payload
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }

  if (!res.ok) {
    /* El 401 de /auth/session es la respuesta normal de «todavía no has
       entrado» y no tiene que disparar nada. */
    if (res.status === 401 && path !== '/auth/session') {
      window.dispatchEvent(new CustomEvent(SESION_CAIDA))
    }
    throw new ApiError(payload?.error ?? `Error ${res.status}`, {
      status: res.status,
      hint: payload?.hint,
      blockedBy: payload?.blockedBy,
      need: payload?.need,
      mustChangePassword: payload?.mustChangePassword,
    })
  }

  return payload
}

export const api = {
  config: (signal) => request('/config', { signal }),
  health: (signal) => request('/health', { signal }),
  /* El rango viaja al backend: la serie sale del histórico, no de lo que
     lleve en memoria el proceso. */
  metrics: (range = '1h', signal) =>
    request(`/metrics?range=${encodeURIComponent(range)}`, { signal }),
  incidents: (range = '24h', soloAbiertos = false, signal) =>
    request(
      `/incidents?range=${encodeURIComponent(range)}${soloAbiertos ? '&open=true' : ''}`,
      { signal },
    ),
  sessions: (signal) => request('/sessions', { signal }),
  slowQueries: (signal) => request('/slow-queries', { signal }),
  storage: (signal) => request('/storage', { signal }),
  audit: (signal) => request('/audit', { signal }),

  /* El identificador es una cadena opaca, no un número: en Oracle RAC es
     `instancia:sid:serial`, porque un SID solo es único en su nodo. */
  killSession: (id, reason) =>
    request(`/sessions/${encodeURIComponent(id)}/kill`, { method: 'POST', body: { reason } }),

  /* Sesión y usuarios */
  session: (signal) => request('/auth/session', { signal }),
  login: (username, password) =>
    request('/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  changePassword: (current, next) =>
    request('/auth/password', { method: 'POST', body: { current, next } }),

  users: (signal) => request('/users', { signal }),
  createUser: (body) => request('/users', { method: 'POST', body }),
  updateUser: (id, body) => request(`/users/${id}`, { method: 'PUT', body }),
  resetUserPassword: (id, password) =>
    request(`/users/${id}/password`, { method: 'PUT', body: { password } }),
  deleteUser: (id) => request(`/users/${id}`, { method: 'DELETE' }),

  /* Agentes */
  agents: (signal) => request('/agents', { signal }),
  setAgentRunning: (id, running) =>
    request(`/agents/${id}/running`, { method: 'POST', body: { running } }),

  /* Notificaciones. Lo que vuelve de `notifications` trae los secretos
     reducidos a booleanos: el navegador nunca ve el valor. */
  notifications: (signal) => request('/notifications', { signal }),
  deliveries: (signal) => request('/notifications/deliveries', { signal }),
  saveChannel: (id, patch) =>
    request(`/notifications/channels/${id}`, { method: 'PUT', body: patch }),
  testChannel: (id) => request(`/notifications/channels/${id}/test`, { method: 'POST' }),
  saveRules: (rules) => request('/notifications/rules', { method: 'PUT', body: rules }),
  saveNoise: (noise) => request('/notifications/noise', { method: 'PUT', body: noise }),
  saveThresholds: (thresholds) =>
    request('/thresholds', { method: 'PUT', body: thresholds }),
}
