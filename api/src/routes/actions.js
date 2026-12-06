import { config } from '../config.js'
import { requireRole } from '../auth.js'
import { list, record } from '../lib/audit.js'

/**
 * Rutas que escriben. Cada una está apagada por defecto y se habilita con una
 * variable de entorno explícita: conceder el permiso es una decisión del
 * operador, no del que despliega.
 */
export default async function actionRoutes(app, { driver }) {
  /* Matar una transacción colgada es trabajo de quien está de guardia, no
     solo del administrador: por eso basta el rol de operador. */
  app.post('/api/sessions/:id/kill', { preHandler: requireRole('operator') }, async (request, reply) => {
    /* Ya no es un número: en Oracle RAC el identificador es
       `instancia:sid:serial`, porque un SID solo es único dentro de su
       nodo. Se valida la forma, no el tipo. */
    const pid = String(request.params.id ?? '')
    if (!/^[A-Za-z0-9:_-]{1,64}$/.test(pid)) {
      return reply.code(400).send({ error: 'identificador de sesión inválido' })
    }

    if (!config.allowKill) {
      await record({
        action: 'kill_session',
        pid,
        result: 'denied',
        reason: 'ALLOW_KILL_SESSION está desactivado',
        by: request.user.username,
        ip: request.ip,
      })
      return reply.code(403).send({
        error: 'cerrar sesiones está deshabilitado en este backend',
        hint: 'arranca con ALLOW_KILL_SESSION=true si quieres permitirlo',
      })
    }

    /* El motivo es obligatorio: una acción destructiva sin motivo en el
       registro no sirve de nada cuando alguien la revise después. */
    const reason = String(request.body?.reason ?? '').trim()
    if (!reason) {
      return reply.code(400).send({ error: 'falta "reason": el motivo queda en la auditoría' })
    }

    try {
      const result = await driver.killSession(pid)
      await record({
        action: 'kill_session',
        pid,
        reason,
        result: result.ok ? 'ok' : 'failed',
        simulated: result.simulated,
        by: request.user.username,
        ip: request.ip,
      })
      if (!result.ok) return reply.code(409).send(result)
      return result
    } catch (err) {
      await record({
        action: 'kill_session',
        pid,
        reason,
        result: 'error',
        error: err.message,
        by: request.user.username,
        ip: request.ip,
      })
      return reply.code(500).send({ error: err.message })
    }
  })

  app.post('/api/execute', { preHandler: requireRole('admin') }, async (request, reply) => {
    if (!config.allowExecute) {
      await record({ action: 'execute', result: 'denied', by: request.user.username, ip: request.ip })
      return reply.code(403).send({
        error: 'ejecutar scripts está deshabilitado en este backend',
        hint: 'arranca con ALLOW_EXECUTE_SCRIPT=true si quieres permitirlo',
      })
    }
    /* Deliberadamente sin implementar: ejecutar SQL arbitrario que propone un
       modelo necesita lista blanca, revisión humana y transacción con
       rollback. Un 501 honesto es mejor que una puerta abierta. */
    return reply.code(501).send({
      error: 'no implementado',
      detail:
        'ejecutar SQL generado requiere lista blanca de sentencias y aprobación humana; ' +
        'no se habilita sin ese diseño',
    })
  })

  /* El registro dice quién cerró qué y a qué hora. Es justo lo que alguien
     querría borrar u ocultar, así que solo lo ve un administrador. */
  app.get('/api/audit', { preHandler: requireRole('admin') }, async (request) => ({
    entries: list(Number.parseInt(request.query.limit ?? '50', 10)),
  }))
}
