import { listAgents, setRunning } from '../agents/index.js'
import { requireRole } from '../auth.js'
import { record } from '../lib/audit.js'

export default async function agentRoutes(app) {
  app.get('/api/agents', async () => {
    const agents = listAgents()
    const findings = agents.flatMap((a) =>
      a.running ? a.findings.map((f) => ({ ...f, agent: a.name, source: a.source })) : [],
    )
    return {
      agents,
      total: findings.length,
      critical: findings.filter((f) => f.level === 'critical').length,
    }
  })

  /* Pausar un vigía deja la base sin esa vigilancia: no es una preferencia
     de pantalla, es una decisión operativa y queda registrada. */
  app.post('/api/agents/:id/running', { preHandler: requireRole('operator') }, async (request, reply) => {
    const running = Boolean(request.body?.running)
    const agent = setRunning(request.params.id, running)
    if (!agent) return reply.code(404).send({ error: 'agente desconocido' })
    await record({
      action: running ? 'agent_resume' : 'agent_pause',
      agent: agent.id,
      by: request.user.username,
      ip: request.ip,
    })
    return agent
  })
}
