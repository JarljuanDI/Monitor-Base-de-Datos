/**
 * Qué sale de la empresa hacia el modelo.
 *
 * El texto de una consulta de producción lleva datos de clientes dentro de sus
 * literales: `WHERE email = 'maria@...'`, RUT, montos, identificadores. Antes
 * de enviar nada a un tercero se tapan.
 *
 * Esto corre en el backend a propósito: si viviera en el navegador, bastaría
 * con desactivarlo desde las herramientas del desarrollador.
 */

/**
 * Tapa valores dejando la consulta legible. Conserva forma, mayúsculas y
 * nombres de objeto para que un DBA la siga reconociendo.
 *
 * Tapa: literales de texto, correos, UUID y números de 4 o más cifras.
 * Respeta los números cortos, que casi siempre son LIMIT, OFFSET o intervalos
 * y ayudan a entender la consulta.
 */
export function redactLiterals(sql) {
  if (!sql) return ''
  return String(sql)
    .replace(/'(?:[^']|'')*'/g, "'•••'")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '•••')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '•••')
    .replace(/\b\d{4,}\b/g, '•••')
}

/**
 * ¿Toca la consulta algún objeto excluido? Los patrones admiten `esquema.*`.
 * Ante la duda se excluye: es preferible no diagnosticar que filtrar.
 */
export function touchesExcluded(sql, patterns) {
  if (!sql || !patterns?.length) return null
  const haystack = String(sql).toLowerCase()
  for (const pattern of patterns) {
    const base = pattern.endsWith('.*') ? pattern.slice(0, -2) : pattern
    if (!base) continue
    const re = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
    if (re.test(haystack)) return pattern
  }
  return null
}

/**
 * Deja un contexto listo para enviar. Devuelve el texto saneado y qué se hizo,
 * para poder enseñárselo al usuario y registrarlo.
 */
export function sanitize(text, { redact = true, excluded = [] } = {}) {
  const blockedBy = touchesExcluded(text, excluded)
  if (blockedBy) {
    return { ok: false, blockedBy, text: '' }
  }
  return {
    ok: true,
    blockedBy: null,
    redacted: redact,
    text: redact ? redactLiterals(text) : String(text ?? ''),
  }
}
