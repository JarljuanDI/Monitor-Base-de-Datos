/**
 * Stream de actividad en vivo (SSE).
 *
 * Igual que en la interfaz, el muestreo vive y muere con la conexión: cuando
 * el navegador cierra, el intervalo se limpia y deja de consultar la base.
 */
export default async function eventRoutes(app, { driver }) {
  app.get('/api/events', (request, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })

    const send = (event, data) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    send('ready', { driver: driver.name, at: new Date().toISOString() })

    let closed = false

    const tick = setInterval(async () => {
      if (closed) return
      try {
        if (driver.nextEvent) {
          const batch = 1 + Math.floor(Math.random() * 3)
          for (let i = 0; i < batch; i++) send('activity', driver.nextEvent())
        } else if (driver.pollActivity) {
          for (const e of await driver.pollActivity()) send('activity', e)
        }
      } catch (err) {
        send('error', { message: err.message })
      }
    }, 900)

    /* Latido: mantiene viva la conexión a través de proxies que cortan
       conexiones ociosas. */
    const beat = setInterval(() => {
      if (!closed) reply.raw.write(': keep-alive\n\n')
    }, 20_000)

    const stop = () => {
      if (closed) return
      closed = true
      clearInterval(tick)
      clearInterval(beat)
      request.log.info('SSE cerrado por el cliente')
    }

    request.raw.on('close', stop)
    request.raw.on('error', stop)
  })
}
