import nodemailer from 'nodemailer'
import { channelSecrets } from './store.js'
import { entregas, guardarEntrega } from './historia.js'
import { record } from './audit.js'

/**
 * Envío real por cada canal.
 *
 * Todos comparten contrato: reciben el mensaje y devuelven
 * `{ ok, ms, detail }`. Un fallo no lanza — se registra y se informa, porque
 * que falle un canal no debe tumbar la detección del incidente.
 *
 * Todos llevan tiempo máximo de espera: un webhook que no responde no puede
 * dejar colgado al agente que lo llamó.
 */

const TIMEOUT_MS = 10_000

/**
 * Cada entrega queda en el histórico, no en un anillo en memoria.
 *
 * «¿Salió el aviso de aquella caída del martes?» es justo la pregunta que
 * se hace después, cuando las últimas cien entregas ya se la han comido.
 */
function logDelivery(entry) {
  const full = { id: `d${Date.now()}${Math.random().toString(36).slice(2, 6)}`, ...entry }
  try {
    guardarEntrega({ ...full, ts: Date.parse(full.at) || Date.now() })
  } catch (err) {
    console.error('[notify] no se pudo guardar la entrega:', err.message)
  }
  return full
}

export function listDeliveries(limit = 50) {
  try {
    return entregas(limit)
  } catch {
    return []
  }
}

/* ------------------------------------------------------------------ */
/* Formato del mensaje                                                  */
/* ------------------------------------------------------------------ */

const SEVERITY_LABEL = { critical: 'CRÍTICO', warning: 'ATENCIÓN', good: 'INFO' }

function plainText(msg) {
  return [
    `[${SEVERITY_LABEL[msg.severity] ?? msg.severity}] ${msg.title}`,
    '',
    msg.detail,
    '',
    `Origen: ${msg.source ?? '—'} · Instancia: ${msg.instance ?? '—'} · ${msg.at}`,
  ].join('\n')
}

function render(template, msg) {
  return String(template ?? '')
    .replaceAll('{{severidad}}', msg.severity ?? '')
    .replaceAll('{{titulo}}', msg.title ?? '')
    .replaceAll('{{detalle}}', msg.detail ?? '')
    .replaceAll('{{agente}}', msg.source ?? '')
    .replaceAll('{{instancia}}', msg.instance ?? '')
    .replaceAll('{{hora}}', msg.at ?? '')
    .replaceAll('{{enlace}}', msg.link ?? '')
}

/* ------------------------------------------------------------------ */
/* Un emisor por canal                                                  */
/* ------------------------------------------------------------------ */

async function sendSmtp(ch, msg) {
  const { host, port, security, user, from, to } = ch.values ?? {}
  if (!host || !to) throw new Error('faltan servidor o destinatarios')

  const transport = nodemailer.createTransport({
    host,
    port: Number(port) || 587,
    secure: security === 'ssl',
    requireTLS: security === 'starttls',
    auth: ch.secrets?.password ? { user, pass: ch.secrets.password } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })

  const info = await transport.sendMail({
    from: from || user,
    to,
    subject: `[${SEVERITY_LABEL[msg.severity] ?? ''}] ${msg.title}`,
    text: plainText(msg),
  })
  return { target: to, detail: info.messageId }
}

/** Error HTTP que conserva el código: de él depende si se reintenta. */
function errorHttp(res, text) {
  const err = new Error(`${res.status} ${res.statusText} · ${text.slice(0, 160)}`)
  err.status = res.status
  return err
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  if (!res.ok) throw errorHttp(res, text)
  return text.slice(0, 160)
}

async function sendGchat(ch, msg) {
  const url = ch.secrets?.webhook
  if (!url) throw new Error('falta la URL del webhook del espacio')
  const detail = await postJson(url, { text: plainText(msg) })
  return { target: 'Espacio de Google Chat', detail }
}

async function sendTelegram(ch, msg) {
  const token = ch.secrets?.token
  const chatId = ch.values?.chatId
  if (!token) throw new Error('falta el token del bot')
  if (!chatId) throw new Error('falta el chat ID')

  const detail = await postJson(`https://api.telegram.org/bot${token}/sendMessage`, {
    chat_id: chatId,
    text: plainText(msg),
    disable_notification: ch.values?.silent === 'silent',
  })
  return { target: `chat ${chatId}`, detail }
}

async function sendSms(ch, msg) {
  const { provider, accountId, from, to } = ch.values ?? {}
  const token = ch.secrets?.authToken
  if (!token || !accountId || !to) throw new Error('faltan credenciales o destinatarios')

  /* Los 160 caracteres se agotan rápido: va lo esencial y nada más. */
  const body = `[${SEVERITY_LABEL[msg.severity] ?? ''}] ${msg.title}`.slice(0, 155)

  if (provider === 'twilio') {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountId}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountId}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ From: from, To: to.split(',')[0].trim(), Body: body }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    const text = await res.text()
    if (!res.ok) throw errorHttp(res, text)
    return { target: to, detail: 'enviado' }
  }

  throw new Error(`proveedor "${provider}" no implementado`)
}

async function sendWebhook(ch, msg) {
  const { url, method, template } = ch.values ?? {}
  if (!url) throw new Error('falta la URL')

  const headers = { 'Content-Type': 'application/json' }
  if (ch.secrets?.authHeader) headers.Authorization = ch.secrets.authHeader

  const res = await fetch(url, {
    method: method || 'POST',
    headers,
    body: template ? render(template, msg) : JSON.stringify(msg),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  if (!res.ok) throw errorHttp(res, text)
  return { target: url, detail: text.slice(0, 160) }
}

/**
 * `fetch` esconde el motivo real en `cause`, así que un puerto cerrado llega
 * como «fetch failed» a secas. Quien configura el canal necesita leer
 * ECONNREFUSED o ENOTFOUND para saber si se equivocó de host o de puerto.
 */
function motivo(err) {
  if (err.name === 'TimeoutError') return `sin respuesta en ${TIMEOUT_MS / 1000} s`
  const causa = err.cause?.code ?? err.cause?.message
  return causa ? `${err.message} · ${causa}` : err.message
}

const SENDERS = {
  smtp: sendSmtp,
  gchat: sendGchat,
  telegram: sendTelegram,
  sms: sendSms,
  webhook: sendWebhook,
}

/* ------------------------------------------------------------------ */
/* Reintentos                                                           */
/* ------------------------------------------------------------------ */

const RETRY_DELAYS = [1000, 5000, 25_000]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Solo se reintenta lo que puede arreglarse solo: un corte de red, un DNS
 * que no resolvió, un 5xx del destino. Un 401 o un 404 van a fallar igual
 * dentro de 25 segundos, y mientras tanto la alerta no sale por los demás
 * canales. Una credencial mal puesta se arregla en la pantalla, no esperando.
 */
function reintentable(err) {
  if (err.name === 'TimeoutError') return true
  if (err.status) return err.status >= 500 || err.status === 429
  return Boolean(err.cause) // fallo a nivel de red
}

/**
 * Envía por un canal y deja constancia pase lo que pase.
 *
 * Un envío de prueba NO se reintenta: hay alguien delante de la pantalla
 * esperando, y lo que necesita es el error ya, no dentro de medio minuto.
 *
 * @returns {Promise<{ok: boolean, ms: number, detail: string}>}
 */
export async function sendTo(channelId, msg, { test = false } = {}) {
  const started = Date.now()
  const ch = await channelSecrets(channelId)
  const send = SENDERS[channelId]

  if (!ch || !send) {
    return { ok: false, ms: 0, detail: `canal "${channelId}" desconocido` }
  }

  const title = test ? `Prueba · ${msg.title}` : msg.title
  const maxIntentos = test ? 0 : RETRY_DELAYS.length
  let ultimo = null

  for (let intento = 0; intento <= maxIntentos; intento++) {
    try {
      const { target, detail } = await send(ch, msg)
      const ms = Date.now() - started
      logDelivery({
        at: new Date().toISOString(),
        channel: channelId,
        severity: msg.severity,
        title,
        target,
        status: 'sent',
        ms,
        note: intento > 0 ? `Entregada al intento ${intento + 1}.` : undefined,
      })
      return { ok: true, ms, detail: detail ?? 'enviado' }
    } catch (err) {
      ultimo = err
      if (intento === maxIntentos || !reintentable(err)) break
      await sleep(RETRY_DELAYS[intento])
    }
  }

  const ms = Date.now() - started
  const detail = motivo(ultimo)
  logDelivery({
    at: new Date().toISOString(),
    channel: channelId,
    severity: msg.severity,
    title,
    target: '—',
    status: 'failed',
    ms,
    note: !test && reintentable(ultimo) ? `${detail} · tras 4 intentos` : detail,
  })
  await record({ action: 'notify', channel: channelId, result: 'error', error: detail })
  return { ok: false, ms, detail }
}

/** Registra que una alerta se agrupó en vez de enviarse. */
export function logGrouped({ channel, severity, title, note }) {
  logDelivery({
    at: new Date().toISOString(),
    channel,
    severity,
    title,
    target: '—',
    status: 'grouped',
    ms: 0,
    note,
  })
}
