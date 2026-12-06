/**
 * Cookies a mano.
 *
 * Es leer una cabecera y escribir otra; traer un plugin para esto añadiría
 * una dependencia más en la ruta de autenticación, que es justo donde menos
 * código ajeno conviene tener.
 */

export function parseCookies(header) {
  const out = {}
  if (!header) return out
  for (const trozo of String(header).split(';')) {
    const i = trozo.indexOf('=')
    if (i < 1) continue
    const k = trozo.slice(0, i).trim()
    if (!k || k in out) continue // la primera gana, como hacen los navegadores
    try {
      out[k] = decodeURIComponent(trozo.slice(i + 1).trim())
    } catch {
      out[k] = trozo.slice(i + 1).trim()
    }
  }
  return out
}

/**
 * @param {object} opts
 * @param {boolean} opts.secure  true detrás de HTTPS. En http://localhost
 *   tiene que ir en false o el navegador descarta la cookie y nadie entra.
 */
export function serializeCookie(name, value, { maxAge, secure = false, path = '/' } = {}) {
  const partes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    'HttpOnly', // fuera del alcance de cualquier script de la página
    'SameSite=Strict', // y con esto, fuera del alcance de un CSRF
  ]
  if (secure) partes.push('Secure')
  if (maxAge !== undefined) partes.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`)
  return partes.join('; ')
}

export function clearCookie(name, { secure = false, path = '/' } = {}) {
  return serializeCookie(name, '', { maxAge: 0, secure, path })
}
