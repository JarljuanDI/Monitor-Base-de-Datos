import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { writeJsonAtomic } from './atomicWrite.js'

/**
 * Configuración persistente: canales, reglas y control de ruido.
 *
 * Vive en el volumen de datos, junto a la auditoría, no en la imagen: una
 * imagen que lleva secretos dentro se puede copiar entera.
 *
 * La regla que gobierna este archivo: **un secreto entra y no sale**. Se
 * guarda, se usa para enviar, y hacia el frontend solo viaja si existe o no.
 */

const FILE = resolve(process.env.CONFIG_FILE ?? './data/config.json')

const DEFAULTS = {
  channels: {
    smtp: { enabled: false, values: {}, secrets: {} },
    gchat: { enabled: false, values: {}, secrets: {} },
    telegram: { enabled: false, values: {}, secrets: {} },
    sms: { enabled: false, values: {}, secrets: {} },
    webhook: { enabled: false, values: {}, secrets: {} },
  },
  rules: {
    locks: { severity: 'critical', channels: [] },
    performance: { severity: 'warning', channels: [] },
    queries: { severity: 'warning', channels: [] },
    storage: { severity: 'warning', channels: [] },
    availability: { severity: 'critical', channels: [] },
  },
  /* Los umbrales viven aquí y no solo en el navegador: son los que usan
     los agentes para decidir qué es un hallazgo. Si vivieran únicamente en
     la interfaz, mover un deslizador no cambiaría nada de lo que vigila el
     backend. */
  thresholds: {
    cpu: 80,
    latency: 120,
    locks: 30,
    storage: 85,
    fra: 75,
  },
  noise: {
    groupWindowMin: 10,
    cooldownMin: 30,
    quietHours: false,
    quietFrom: '22:00',
    quietTo: '07:00',
    escalateAfterMin: 15,
  },
}

let cache = null

function clone(value) {
  return structuredClone(value)
}

export async function load() {
  if (cache) return cache
  try {
    cache = { ...clone(DEFAULTS), ...JSON.parse(await readFile(FILE, 'utf8')) }
  } catch {
    cache = clone(DEFAULTS)
  }
  return cache
}

async function persist() {
  await writeJsonAtomic(FILE, cache)
}

/**
 * Lo que puede ver el frontend. Los secretos se reducen a un booleano:
 * «está configurado» es todo lo que la interfaz necesita saber.
 */
export async function publicState() {
  const state = await load()
  const channels = {}
  for (const [id, ch] of Object.entries(state.channels)) {
    channels[id] = {
      enabled: ch.enabled,
      values: clone(ch.values),
      secrets: Object.fromEntries(
        Object.entries(ch.secrets).map(([k, v]) => [k, Boolean(v)]),
      ),
    }
  }
  return {
    channels,
    rules: clone(state.rules),
    noise: clone(state.noise),
    thresholds: clone(state.thresholds),
  }
}

/** Valores de un canal, secretos incluidos. Solo para enviar. */
export async function channelSecrets(id) {
  const state = await load()
  return state.channels[id] ?? null
}

export async function saveChannel(id, patch) {
  const state = await load()
  const ch = state.channels[id]
  if (!ch) return null

  if (typeof patch.enabled === 'boolean') ch.enabled = patch.enabled
  if (patch.values) ch.values = { ...ch.values, ...patch.values }

  /* Un secreto se reemplaza con una cadena nueva o se borra con null.
     Si el frontend manda `true` está devolviendo el booleano que le dimos,
     no un valor: se ignora para no machacar el secreto real con "true". */
  if (patch.secrets) {
    for (const [k, v] of Object.entries(patch.secrets)) {
      if (v === null || v === false) delete ch.secrets[k]
      else if (typeof v === 'string' && v.length > 0) ch.secrets[k] = v
    }
  }

  await persist()
  return publicState()
}

export async function saveRules(rules) {
  const state = await load()
  state.rules = { ...state.rules, ...rules }
  await persist()
  return publicState()
}

export async function saveThresholds(thresholds) {
  const state = await load()
  state.thresholds = { ...state.thresholds, ...thresholds }
  await persist()
  return publicState()
}

export async function getThresholds() {
  return (await load()).thresholds
}

export async function saveNoise(noise) {
  const state = await load()
  state.noise = { ...state.noise, ...noise }
  await persist()
  return publicState()
}
