import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

import { writeJsonAtomic } from './atomicWrite.js'
import { checkStrength, hashPassword } from './password.js'

/**
 * Usuarios locales.
 *
 * Viven en su propio archivo, aparte de la configuración: son datos de otra
 * naturaleza y conviene poder darles otros permisos, otra copia de seguridad
 * y otro ciclo de vida.
 *
 * Igual que con los secretos de los canales, **el hash no sale de aquí**.
 * Todo lo que devuelve este módulo hacia fuera pasa por `publico()`.
 *
 * Si algún día entra un SSO corporativo, se engancha en este módulo y en
 * `auth.js`: el resto del backend solo conoce `request.user` con su rol.
 */

const FILE = resolve(process.env.USERS_FILE ?? './data/users.json')

export const ROLES = ['viewer', 'operator', 'admin']

export const ROLE_LABEL = {
  viewer: 'Visor',
  operator: 'Operador',
  admin: 'Administrador',
}

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/

let cache = null
let visto = 0 // mtime del archivo la última vez que lo leímos

/**
 * Lee del disco, y **vuelve a leer si el archivo cambió por fuera**.
 *
 * Esto no es paranoia: `npm run reset:admin` corre en otro proceso y escribe
 * este mismo archivo. Sin comprobar la fecha, el servidor seguía sirviendo
 * los usuarios que cargó al arrancar y la contraseña recién restablecida no
 * valía — la herramienta de recuperación no recuperaba nada hasta
 * reiniciar, que es justo lo que no puedes hacer con calma cuando te has
 * quedado fuera.
 *
 * Un `stat` por lectura es intrascendente al lado de un scrypt.
 */
async function load() {
  let mtime = 0
  try {
    mtime = (await stat(FILE)).mtimeMs
  } catch {
    mtime = 0
  }

  if (cache && mtime === visto) return cache

  try {
    const raw = JSON.parse(await readFile(FILE, 'utf8'))
    cache = { users: Array.isArray(raw.users) ? raw.users : [] }
  } catch {
    cache = { users: [] }
  }
  visto = mtime
  return cache
}

async function persist() {
  await writeJsonAtomic(FILE, cache, { log: logger })
  /* Nuestra propia escritura no cuenta como cambio ajeno. */
  try {
    visto = (await stat(FILE)).mtimeMs
  } catch {
    visto = 0
  }
}

/** El servidor inyecta su logger; sin él, los avisos van a la consola. */
let logger = console

export function setLogger(l) {
  logger = l
}

/** Lo único que puede cruzar hacia una respuesta HTTP. */
function publico(u) {
  if (!u) return null
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role,
    disabled: Boolean(u.disabled),
    mustChangePassword: Boolean(u.mustChangePassword),
    createdAt: u.createdAt,
    lastLogin: u.lastLogin ?? null,
  }
}

/* ------------------------------------------------------------------ */

export async function listUsers() {
  const { users } = await load()
  return users
    .map(publico)
    .sort((a, b) => a.username.localeCompare(b.username, 'es'))
}

export async function findByUsername(username) {
  const { users } = await load()
  const buscado = String(username ?? '').trim().toLowerCase()
  return users.find((u) => u.username === buscado) ?? null
}

export async function findById(id) {
  const { users } = await load()
  return users.find((u) => u.id === id) ?? null
}

/** Cuántos administradores habilitados quedarían si `excepto` desapareciera. */
async function adminsRestantes(excepto) {
  const { users } = await load()
  return users.filter((u) => u.role === 'admin' && !u.disabled && u.id !== excepto).length
}

/**
 * La barandilla que evita el peor error operativo posible: quedarse sin
 * ningún administrador y tener que editar el JSON a mano dentro del
 * contenedor para volver a entrar.
 */
async function asegurarQuedaUnAdmin(id, { accion }) {
  if ((await adminsRestantes(id)) === 0) {
    const err = new Error(`no puedes ${accion}: es el único administrador habilitado`)
    err.code = 'LAST_ADMIN'
    throw err
  }
}

function validarAlta({ username, role, name }) {
  const user = String(username ?? '').trim().toLowerCase()
  if (!USERNAME_RE.test(user)) {
    return {
      error:
        'el usuario va en minúsculas, entre 3 y 32 caracteres, y solo admite letras, ' +
        'números, punto, guion y guion bajo',
    }
  }
  if (!ROLES.includes(role)) return { error: `rol desconocido: ${role}` }
  return { username: user, name: String(name ?? '').trim() || user, role }
}

export async function createUser({ username, name, role, password }) {
  const datos = validarAlta({ username, name, role })
  if (datos.error) return datos

  const flojo = checkStrength(password)
  if (flojo) return { error: flojo }

  if (await findByUsername(datos.username)) {
    return { error: `el usuario "${datos.username}" ya existe` }
  }

  const user = {
    id: randomUUID(),
    ...datos,
    password: await hashPassword(password),
    disabled: false,
    mustChangePassword: false,
    createdAt: new Date().toISOString(),
    lastLogin: null,
  }

  cache.users.push(user)
  await persist()
  return { user: publico(user) }
}

export async function updateUser(id, patch) {
  const user = await findById(id)
  if (!user) return { error: 'usuario desconocido' }

  if (patch.role !== undefined) {
    if (!ROLES.includes(patch.role)) return { error: `rol desconocido: ${patch.role}` }
    if (user.role === 'admin' && patch.role !== 'admin') {
      await asegurarQuedaUnAdmin(user.id, { accion: 'bajarle el rol' })
    }
    user.role = patch.role
  }

  if (patch.disabled !== undefined) {
    if (patch.disabled && user.role === 'admin') {
      await asegurarQuedaUnAdmin(user.id, { accion: 'deshabilitarlo' })
    }
    user.disabled = Boolean(patch.disabled)
  }

  if (patch.name !== undefined) user.name = String(patch.name).trim() || user.username

  await persist()
  return { user: publico(user) }
}

export async function deleteUser(id) {
  const user = await findById(id)
  if (!user) return { error: 'usuario desconocido' }
  if (user.role === 'admin') await asegurarQuedaUnAdmin(user.id, { accion: 'borrarlo' })

  cache.users = cache.users.filter((u) => u.id !== id)
  await persist()
  return { ok: true, username: user.username }
}

export async function setPassword(id, plain, { forzarCambio = false } = {}) {
  const user = await findById(id)
  if (!user) return { error: 'usuario desconocido' }

  const flojo = checkStrength(plain)
  if (flojo) return { error: flojo }

  user.password = await hashPassword(plain)
  user.mustChangePassword = forzarCambio
  await persist()
  return { user: publico(user) }
}

export async function markLogin(id) {
  const user = await findById(id)
  if (!user) return
  user.lastLogin = new Date().toISOString()
  await persist()
}

export { publico as publicUser }

/* ------------------------------------------------------------------ */
/* Primer arranque                                                      */
/* ------------------------------------------------------------------ */

/**
 * Sin usuarios no se puede entrar, así que el primer arranque crea un
 * administrador.
 *
 * La contraseña sale de `ADMIN_PASSWORD` o, si no está, se genera al azar y
 * se imprime **una sola vez** en el log del servidor. Nunca hay una
 * contraseña por defecto en el código: un `admin/admin` que nadie cambió es
 * la forma más común de que entren.
 *
 * @returns {Promise<{creado: boolean, username?: string, password?: string, generada?: boolean}>}
 */
export async function ensureBootstrap() {
  const { users } = await load()
  if (users.length > 0) return { creado: false }

  const username = (process.env.ADMIN_USERNAME ?? 'admin').trim().toLowerCase()
  const desdeEntorno = process.env.ADMIN_PASSWORD ?? ''
  const generada = !desdeEntorno
  const password = desdeEntorno || randomBytes(18).toString('base64url')

  const res = await createUser({
    username,
    name: 'Administrador',
    role: 'admin',
    password,
  })
  if (res.error) return { creado: false, error: res.error }

  /* Una contraseña puesta por quien despliega es suya y la conoce; una
     generada aquí hay que cambiarla en cuanto entre. */
  if (generada) {
    const u = await findByUsername(username)
    u.mustChangePassword = true
    await persist()
  }

  return { creado: true, username, password, generada }
}
