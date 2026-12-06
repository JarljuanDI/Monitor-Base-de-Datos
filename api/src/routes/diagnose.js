import Anthropic from '@anthropic-ai/sdk'
import { config } from '../config.js'
import { requireRole } from '../auth.js'
import { record } from '../lib/audit.js'
import { SYSTEM, buildPrompt } from '../lib/prompts.js'
import { sanitize } from '../lib/redact.js'

/* El cliente se construye una vez; resuelve la credencial del entorno. */
const client = config.anthropic.configured ? new Anthropic() : null

const DEMO = `## Diagnóstico

Sin \`ANTHROPIC_API_KEY\` el backend no llama al modelo y responde esto.

La cadena completa sí funciona: el contexto se armó, los literales se taparon
y el streaming llega hasta el navegador. Lo único simulado es el texto.

## Para activarlo

\`\`\`bash
export ANTHROPIC_API_KEY=sk-ant-...
\`\`\`

Y reinicia el backend. El estado en Configuración pasará a «Conectado».`

/** Escribe texto en trozos, como lo haría el modelo. */
async function streamDemo(reply) {
  for (const chunk of DEMO.match(/\s*\S+/g) ?? []) {
    reply.raw.write(chunk)
    await new Promise((r) => setTimeout(r, 12))
  }
}

export default async function diagnoseRoutes(app) {
  /** Vista previa: qué se enviaría, sin gastar un token. */
  app.post('/api/diagnose/preview', { preHandler: requireRole('operator') }, async (request, reply) => {
    const built = buildPrompt(request.body?.context, {
      redact: config.redact,
      excluded: config.excludedObjects,
    })
    if (!built.ok) {
      if (built.invalid) return reply.code(400).send({ error: built.invalid })
      return reply.code(422).send({
        error: 'el contexto toca un objeto excluido',
        blockedBy: built.blockedBy,
      })
    }
    return { ...built, system: SYSTEM, model: config.anthropic.model }
  })

  /* Cada llamada gasta tokens de verdad. No es una vista: es un gasto, y
     por eso no lo dispara cualquiera que pueda mirar. */
  app.post('/api/diagnose', { preHandler: requireRole('operator') }, async (request, reply) => {
    const { context, prompt: edited } = request.body ?? {}

    /*
     * El usuario puede editar el prompt en la interfaz, así que aceptamos su
     * texto — pero pasa igualmente por el saneado. La redacción se aplica
     * aquí y no en el navegador justo por esto: si viviera en el cliente,
     * bastaría con editar el prompt para saltársela.
     */
    let promptText
    if (typeof edited === 'string' && edited.trim()) {
      const clean = sanitize(edited, {
        redact: config.redact,
        excluded: config.excludedObjects,
      })
      if (!clean.ok) {
        return reply.code(422).send({
          error: 'el prompt toca un objeto excluido',
          blockedBy: clean.blockedBy,
        })
      }
      promptText = clean.text
    } else {
      const built = buildPrompt(context, {
        redact: config.redact,
        excluded: config.excludedObjects,
      })
      if (!built.ok) {
        if (built.invalid) {
          return reply.code(400).send({
            error: built.invalid,
            hint: 'envía "context" con el incidente, o "prompt" con texto propio',
          })
        }
        return reply.code(422).send({
          error: 'el contexto toca un objeto excluido',
          blockedBy: built.blockedBy,
        })
      }
      promptText = built.prompt
    }

    const kind = context?.kind ?? 'custom'
    const started = Date.now()

    reply.raw.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    })

    if (!client) {
      await streamDemo(reply)
      reply.raw.end()
      await record({ action: 'diagnose', kind, mode: 'demo', redacted: config.redact, ip: request.ip })
      return reply
    }

    /* Si el cliente se va, se aborta la llamada: no se paga por tokens que
       nadie va a leer. */
    const controller = new AbortController()
    request.raw.on('close', () => controller.abort())

    try {
      const stream = client.beta.messages.stream(
        {
          model: config.anthropic.model,
          max_tokens: config.anthropic.maxTokens,
          system: SYSTEM,
          messages: [{ role: 'user', content: promptText }],
          /* Un diagnóstico de DBA no es trivial: pensamiento adaptativo.
             En Opus 5.5 el esfuerzo por defecto es `medium`, así que se fija. */
          thinking: { type: 'adaptive' },
          output_config: { effort: config.anthropic.effort },
          /* Si una clasificación de seguridad declina, el servidor reintenta
             en otro modelo dentro de la misma llamada en vez de cortar. */
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal: controller.signal },
      )

      stream.on('text', (delta) => {
        if (!reply.raw.writableEnded) reply.raw.write(delta)
      })

      const message = await stream.finalMessage()

      if (message.stop_reason === 'refusal') {
        reply.raw.write(
          `\n\n> El modelo declinó responder (${message.stop_details?.category ?? 'sin categoría'}).`,
        )
      } else if (message.stop_reason === 'max_tokens') {
        reply.raw.write('\n\n> Respuesta cortada por el límite de tokens.')
      }

      reply.raw.end()

      await record({
        action: 'diagnose',
        kind,
        mode: 'live',
        model: message.model,
        redacted: config.redact,
        stopReason: message.stop_reason,
        inputTokens: message.usage?.input_tokens,
        outputTokens: message.usage?.output_tokens,
        ms: Date.now() - started,
        ip: request.ip,
      })
    } catch (err) {
      if (controller.signal.aborted) {
        request.log.info('diagnóstico abortado por el cliente')
        return reply
      }

      /* Cadena de errores, de lo más específico a lo más general: tratar un
         429 igual que un 400 esconde que uno se reintenta y el otro no. */
      let detail
      if (err instanceof Anthropic.AuthenticationError) {
        detail = 'La API key es inválida o ha caducado.'
      } else if (err instanceof Anthropic.RateLimitError) {
        detail = 'Límite de peticiones alcanzado. Reintenta en unos segundos.'
      } else if (err instanceof Anthropic.BadRequestError) {
        detail = `Petición rechazada: ${err.message}`
      } else if (err instanceof Anthropic.APIConnectionError) {
        detail = 'No se pudo conectar con la API.'
      } else if (err instanceof Anthropic.APIError) {
        detail = `Error ${err.status} de la API: ${err.message}`
      } else {
        detail = err.message
      }

      request.log.error({ err }, 'fallo en el diagnóstico')
      if (!reply.raw.writableEnded) {
        reply.raw.write(`\n\n> **Error.** ${detail}`)
        reply.raw.end()
      }

      await record({ action: 'diagnose', kind, mode: 'live', result: 'error', error: detail, ip: request.ip })
    }

    return reply
  })
}
