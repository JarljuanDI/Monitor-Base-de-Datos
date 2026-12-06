import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

/**
 * Hash de contraseñas con scrypt, que viene en Node: una dependencia menos
 * que auditar en algo que guarda credenciales.
 *
 * scrypt es deliberadamente caro en CPU **y en memoria**. Esa segunda parte
 * es la que importa: quien robe el archivo de usuarios no puede acelerar el
 * ataque con una GPU, porque cada intento le cuesta 32 MB.
 *
 * El hash se guarda con sus parámetros dentro. Cuando dentro de unos años
 * 2^15 se quede corto, basta subir N y los hashes viejos se siguen pudiendo
 * verificar con los suyos.
 */

const scryptAsync = promisify(scrypt)

const N = 2 ** 15
const R = 8
const P = 1
const KEYLEN = 64

/* scrypt necesita 128·N·r bytes = 32 MiB justos, y el límite por defecto de
   Node son esos mismos 32 MiB: sin margen explícito, lanza. */
const MAXMEM = 128 * N * R * 2

/** 12 caracteres. Menos que eso no aguanta un diccionario, por mucho scrypt. */
export const MIN_LENGTH = 12

async function derive(plain, salt, { n = N, r = R, p = P } = {}) {
  /* NFKC: dos teclados distintos escriben «añoluz» con bytes distintos y la
     misma contraseña dejaría de validar. */
  return scryptAsync(String(plain).normalize('NFKC'), salt, KEYLEN, {
    N: n,
    r,
    p,
    maxmem: MAXMEM,
  })
}

export async function hashPassword(plain) {
  const salt = randomBytes(16)
  const key = await derive(plain, salt)
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
}

/**
 * Compara en tiempo constante. Un `===` filtra, carácter a carácter, cuánto
 * acertó quien lo intenta.
 */
export async function verifyPassword(plain, stored) {
  const parts = String(stored ?? '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false

  const [, n, r, p, saltB64, keyB64] = parts
  const salt = Buffer.from(saltB64, 'base64')
  const esperado = Buffer.from(keyB64, 'base64')
  if (salt.length === 0 || esperado.length !== KEYLEN) return false

  try {
    const key = await derive(plain, salt, {
      n: Number(n),
      r: Number(r),
      p: Number(p),
    })
    return timingSafeEqual(key, esperado)
  } catch {
    return false
  }
}

/**
 * Quema el mismo trabajo que una verificación real.
 *
 * Sin esto, un usuario que no existe responde en microsegundos y uno que sí
 * existe tarda cien milisegundos: eso solo ya permite enumerar las cuentas
 * del sistema sin acertar ni una contraseña.
 */
export async function dummyVerify() {
  await derive('contraseña que no es de nadie', Buffer.alloc(16, 7))
  return false
}

/** @returns {string|null} el motivo del rechazo, o null si sirve. */
export function checkStrength(plain) {
  const value = String(plain ?? '')
  if (value.length < MIN_LENGTH) {
    return `la contraseña necesita al menos ${MIN_LENGTH} caracteres`
  }
  if (value.length > 256) return 'la contraseña no puede pasar de 256 caracteres'
  if (value.trim().length === 0) return 'la contraseña no puede ser solo espacios'
  return null
}
