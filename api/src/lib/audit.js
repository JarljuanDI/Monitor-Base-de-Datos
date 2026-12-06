import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

/**
 * Registro de todo lo que importa después: qué se envió al modelo, qué sesión
 * se cerró, qué script se ejecutó. Append-only en disco, más una ventana en
 * memoria para que la interfaz la pueda leer sin tocar el archivo.
 *
 * No es decorativo: sin esto nadie puede responder «¿quién cerró la sesión
 * 3188 el martes?», que es la primera pregunta tras un incidente.
 */

const FILE = resolve(process.env.AUDIT_FILE ?? './data/audit.jsonl')
const MEMORY_LIMIT = 200
const recent = []

export async function record(event) {
  const entry = {
    at: new Date().toISOString(),
    ...event,
  }

  recent.unshift(entry)
  if (recent.length > MEMORY_LIMIT) recent.length = MEMORY_LIMIT

  try {
    await mkdir(dirname(FILE), { recursive: true })
    await appendFile(FILE, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch (err) {
    // Que no se pueda escribir el registro no debe tumbar la petición, pero
    // tiene que verse en los logs del servidor.
    console.error('[audit] no se pudo escribir:', err.message)
  }

  return entry
}

export function list(limit = 50) {
  return recent.slice(0, limit)
}
