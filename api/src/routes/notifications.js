import { listDeliveries, sendTo } from '../lib/notify.js'
import { requireRole } from '../auth.js'
import { record } from '../lib/audit.js'
import {
  publicState,
  saveChannel,
  saveNoise,
  saveRules,
  saveThresholds,
} from '../lib/store.js'

export default async function notificationRoutes(app) {
  const soloAdmin = { preHandler: requireRole('admin') }

  /* Nunca devuelve un secreto: solo si está configurado o no. Aun así es
     cosa de administradores, porque lleva destinatarios y chat IDs. */
  app.get('/api/notifications', soloAdmin, async () => publicState())

  app.put('/api/notifications/channels/:id', soloAdmin, async (request, reply) => {
    const next = await saveChannel(request.params.id, request.body ?? {})
    if (!next) return reply.code(404).send({ error: 'canal desconocido' })
    await record({
      action: 'config',
      target: `channel:${request.params.id}`,
      // Se registra QUÉ campos cambiaron, jamás sus valores.
      fields: Object.keys(request.body?.values ?? {}),
      secrets: Object.keys(request.body?.secrets ?? {}),
      by: request.user.username,
      ip: request.ip,
    })
    return next
  })

  /**
   * Envío de prueba. Manda un mensaje DE VERDAD por el canal: es la única
   * forma de saber que la configuración sirve. Un «parece correcto» sin
   * tráfico real no prueba nada.
   */
  /* Probar un canal manda un mensaje de verdad, pero no cambia nada: le
     basta el operador, que es quien necesita saber si la alerta va a salir. */
  app.post(
    '/api/notifications/channels/:id/test',
    { preHandler: requireRole('operator') },
    async (request) => {
    const id = request.params.id
    const res = await sendTo(
      id,
      {
        severity: 'good',
        title: 'Prueba de canal desde Sentinel DB',
        detail:
          'Si has recibido esto, el canal está bien configurado y las alertas ' +
          'llegarán por aquí.',
        source: 'Prueba manual',
        instance: process.env.INSTANCE_NAME ?? 'instancia monitoreada',
        at: new Date().toISOString(),
      },
      { test: true },
    )
      await record({
        action: 'notify_test',
        channel: id,
        result: res.ok ? 'ok' : 'error',
        by: request.user.username,
        ip: request.ip,
      })
      return res
    },
  )

  app.put('/api/notifications/rules', soloAdmin, async (request) => saveRules(request.body ?? {}))
  app.put('/api/notifications/noise', soloAdmin, async (request) => saveNoise(request.body ?? {}))

  /* El historial de entregas sí lo ve cualquiera: «esa alerta salió o no»
     es la pregunta de quien está de guardia, y no revela ningún secreto. */
  app.get('/api/notifications/deliveries', async (request) => ({
    deliveries: listDeliveries(Number.parseInt(request.query.limit ?? '50', 10)),
  }))

  /**
   * Los umbrales deciden qué es un hallazgo, así que los usa el backend.
   * Si vivieran solo en el navegador, mover un deslizador no cambiaría nada
   * de lo que vigilan los agentes.
   */
  app.put('/api/thresholds', soloAdmin, async (request) => saveThresholds(request.body ?? {}))
}
