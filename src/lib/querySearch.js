/**
 * Búsqueda de consultas por forma, no por texto.
 *
 * Dos consultas "iguales" casi nunca coinciden carácter a carácter: cambian
 * los literales, los parámetros, el espaciado y los comentarios. Se normaliza
 * cada una a su patrón y se comparan esos patrones.
 */

/** Reduce una consulta a su forma: literales y parámetros fuera. */
export function normalize(sql) {
  return (
    sql
      // comentarios
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      // literales de texto (incluye '' escapada)
      .replace(/'(?:[^']|'')*'/g, '?')
      // números
      .replace(/\b\d+(?:\.\d+)?\b/g, '?')
      // marcadores de parámetro: $1, :1, :name, @p1
      .replace(/[$:@][A-Za-z0-9_]+/g, '?')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase()
      // IN (?, ?, ?) y IN (?) son la misma forma
      .replace(/IN\s*\(\s*(?:\?\s*,\s*)*\?\s*\)/g, 'IN (?)')
      .replace(/;\s*$/, '')
  )
}

/**
 * Quita de una consulta lo que podría ser dato de un cliente, dejándola
 * legible. No es lo mismo que `normalize`: aquella aplasta la consulta a un
 * patrón para comparar; esta conserva forma y mayúsculas para que un humano
 * la siga leyendo, y solo tapa los valores.
 *
 * Tapa: literales de texto, números de 4 o más cifras (identificadores,
 * montos, RUT), correos y UUID. Deja en paz los números cortos, que casi
 * siempre son LIMIT, OFFSET o intervalos y ayudan a entender la consulta.
 */
export function redactLiterals(sql) {
  if (!sql) return ''
  return sql
    .replace(/'(?:[^']|'')*'/g, "'•••'")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '•••')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '•••')
    .replace(/\b\d{4,}\b/g, '•••')
}

function tokens(sql) {
  return normalize(sql)
    .split(/[^A-Z0-9_?]+/)
    .filter(Boolean)
}

/**
 * Similitud 0–1 entre dos consultas.
 * Jaccard sobre los tokens del patrón, con bonificación cuando la secuencia
 * de tokens coincide: distingue dos consultas con las mismas palabras pero
 * en otro orden.
 */
export function similarity(a, b) {
  const na = normalize(a)
  const nb = normalize(b)
  if (!na || !nb) return 0
  if (na === nb) return 1

  const ta = tokens(a)
  const tb = tokens(b)
  const setA = new Set(ta)
  const setB = new Set(tb)

  let shared = 0
  for (const t of setA) if (setB.has(t)) shared++
  const union = setA.size + setB.size - shared
  const jaccard = union ? shared / union : 0

  // Prefijo común: dos SELECT con las mismas columnas empiezan igual.
  const len = Math.min(ta.length, tb.length)
  let prefix = 0
  while (prefix < len && ta[prefix] === tb[prefix]) prefix++
  const order = len ? prefix / len : 0

  return Math.min(1, jaccard * 0.78 + order * 0.22)
}

/**
 * Busca en el corpus las consultas más parecidas a `input`.
 * @returns {Array<object & {score: number, exact: boolean}>}
 */
export function findSimilar(input, corpus, { min = 0.3, limit = 8 } = {}) {
  if (!input?.trim()) return []
  const target = normalize(input)

  return corpus
    .map((entry) => ({
      ...entry,
      score: similarity(input, entry.sql),
      exact: normalize(entry.sql) === target,
    }))
    .filter((entry) => entry.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
