import { randomBytes } from 'node:crypto'

import {
  createUser,
  findByUsername,
  listUsers,
  setPassword,
  updateUser,
} from '../lib/users.js'

/**
 * Salida de emergencia: recuperar el acceso de administrador.
 *
 * Hace falta porque la contraseña del primer arranque se imprime **una sola
 * vez** en el log, y `docker compose up --build` recrea el contenedor: ese
 * log desaparece con él. Sin esta herramienta, la única salida era editar
 * a mano el JSON dentro del volumen, que es justo lo que no quieres estar
 * averiguando el día que te quedas fuera.
 *
 *     docker compose exec api npm run reset:admin
 *     docker compose exec api npm run reset:admin -- jperez
 *
 * No es un agujero: para ejecutarlo hace falta poder abrir una shell dentro
 * del contenedor, y quien puede hacer eso ya tiene la máquina. Lo que evita
 * es que la recuperación sea un procedimiento improvisado.
 *
 * Deja la cuenta obligada a cambiar la contraseña al entrar.
 */

const objetivo = process.argv[2]?.trim().toLowerCase()

const usuarios = await listUsers()
let destino = null

if (objetivo) {
  destino = usuarios.find((u) => u.username === objetivo) ?? null
  if (!destino) {
    console.error(`No existe el usuario "${objetivo}".`)
    console.error(`Hay: ${usuarios.map((u) => u.username).join(', ') || '(ninguno)'}`)
    process.exit(1)
  }
} else {
  /* Sin argumento: el primer administrador por orden alfabético, aunque
     esté deshabilitado — recuperarlo es justo el caso de uso. */
  destino = usuarios.find((u) => u.role === 'admin') ?? null
}

const password = process.env.ADMIN_PASSWORD || randomBytes(18).toString('base64url')
let username

if (destino) {
  username = destino.username
  await setPassword(destino.id, password, { forzarCambio: true })
  /* Si estaba deshabilitado o le habían bajado el rol, no sirve de nada
     darle una contraseña nueva. */
  if (destino.disabled || destino.role !== 'admin') {
    await updateUser(destino.id, { role: 'admin', disabled: false })
  }
} else {
  username = process.env.ADMIN_USERNAME ?? 'admin'
  const res = await createUser({
    username,
    name: 'Administrador',
    role: 'admin',
    password,
  })
  if (res.error) {
    console.error(`No se pudo crear el administrador: ${res.error}`)
    process.exit(1)
  }
  const creado = await findByUsername(username)
  await setPassword(creado.id, password, { forzarCambio: true })
}

const banner = '─'.repeat(68)
console.log(
  [
    '',
    banner,
    `  Acceso restablecido para "${username}" (Administrador)`,
    `  Contraseña: ${password}`,
    '',
    '  Se muestra UNA SOLA VEZ y habrá que cambiarla al entrar.',
    '  Sus sesiones abiertas, si las había, seguirán valiendo hasta que',
    '  el backend se reinicie: las sesiones viven en memoria.',
    banner,
  ].join('\n'),
)
