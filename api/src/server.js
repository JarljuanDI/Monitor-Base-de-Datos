import Fastify from 'fastify'
import cors from '@fastify/cors'

import { config, publicConfig } from './config.js'
import { createDriver } from './drivers/index.js'
import { installAuth } from './auth.js'
import { startAgents, stopAgents } from './agents/index.js'
import { iniciarMuestreo, detenerMuestreo } from './muestreo.js'
import { iniciarLatido, detenerLatido } from './latido.js'
import { cerrar as cerrarHistoria, setLogger as setLoggerHistoria } from './lib/historia.js'
import { startSessionSweeper, stopSessionSweeper } from './lib/sessions.js'
import { ensureBootstrap, setLogger } from './lib/users.js'
import actionRoutes from './routes/actions.js'
import authRoutes from './routes/auth.js'
import agentRoutes from './routes/agents.js'
import dataRoutes from './routes/data.js'
import diagnoseRoutes from './routes/diagnose.js'
import eventRoutes from './routes/events.js'
import notificationRoutes from './routes/notifications.js'

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    /* Nunca registrar cabeceras: ahí viajan cookies y tokens. */
    serializers: {
      req: (req) => ({ method: req.method, url: req.url, ip: req.ip }),
    },
  },
  bodyLimit: 1_048_576,
  /* Detrás de nginx, la IP real viaja en X-Forwarded-For. Sin esto la
     auditoría anota la del proxy para todo el mundo. */
  trustProxy: config.trustProxy,
})

const driver = createDriver()

/* En producción el frontend se sirve del mismo origen y nginx hace de proxy,
   así que CORS sobra. Solo se abre si alguien lo pide de forma explícita,
   que es el caso de `npm run dev` con Vite en otro puerto. */
if (config.corsOrigin) {
  if (config.corsOrigin === '*') {
    /* Una cookie de sesión con `origin: *` y credenciales es un CSRF
       servido en bandeja: cualquier página de internet podría llamar a
       este backend con la sesión de quien la visite. */
    throw new Error('CORS_ORIGIN="*" no se admite con autenticación: enumera los orígenes')
  }
  await app.register(cors, {
    origin: config.corsOrigin.split(','),
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
  })
}

/* Antes que las rutas: un hook de autenticación que llega tarde deja
   rutas sin vigilar, que es justo lo que viene a evitar. */
installAuth(app)

await app.register(authRoutes)

await app.register(dataRoutes, { driver })
await app.register(actionRoutes, { driver })
await app.register(eventRoutes, { driver })
await app.register(diagnoseRoutes)
await app.register(agentRoutes)
await app.register(notificationRoutes)

app.setNotFoundHandler((request, reply) => {
  reply.code(404).send({ error: 'ruta no encontrada', path: request.url })
})

async function shutdown(signal) {
  app.log.info(`${signal}: cerrando`)
  try {
    stopAgents()
    detenerMuestreo()
    detenerLatido()
    stopSessionSweeper()
    cerrarHistoria()
    await app.close()
    await driver.close()
  } finally {
    process.exit(0)
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

try {
  /* Sin usuarios no se entra, así que el primer arranque crea el admin.
     Pasa antes de escuchar: que nadie llegue a una puerta sin llaves. */
  setLogger(app.log)
  const inicial = await ensureBootstrap()
  if (inicial.creado) {
    const banner = '─'.repeat(68)
    /* La contraseña generada se imprime aquí y en ningún otro sitio: no
       vuelve a estar disponible ni en la API ni en el archivo, donde solo
       queda su hash. */
    app.log.warn(
      [
        '',
        banner,
        `  PRIMER ARRANQUE — se creó el administrador "${inicial.username}"`,
        ...(inicial.generada
          ? [
              `  Contraseña generada: ${inicial.password}`,
              '  Se muestra UNA SOLA VEZ. Cámbiala al entrar: la aplicación',
              '  no te dejará hacer nada más hasta que lo hagas.',
            ]
          : ['  Contraseña tomada de ADMIN_PASSWORD.']),
        banner,
      ].join('\n'),
    )
  }

  /* Quedarse sin administradores habilitados deja la instalación sin
     gobierno. La API no lo permite, pero un archivo editado a mano o una
     restauración a medias sí. Mejor decirlo al arrancar que descubrirlo
     intentando entrar. */
  const { listUsers } = await import('./lib/users.js')
  const admins = (await listUsers()).filter((u) => u.role === 'admin' && !u.disabled)
  if (admins.length === 0) {
    app.log.error(
      'No hay ningún administrador habilitado. Recupéralo con: ' +
        'docker compose exec api npm run reset:admin',
    )
  }

  startSessionSweeper()
  await app.listen({ port: config.port, host: config.host })
  const c = publicConfig()
  app.log.info(
    `driver=${c.driver} · IA=${c.ai.configured ? c.ai.model : 'modo demo'} · ` +
      `redacción=${c.privacy.redact ? 'on' : 'OFF'} · ` +
      `kill=${c.permissions.killSession ? 'permitido' : 'bloqueado'} · ` +
      `cookie=${config.auth.cookieSecure ? 'Secure' : 'sin Secure (solo para http local)'}`,
  )
  /* El muestreador primero: los agentes leen la muestra que deja, así que
     arrancarlos antes les daría una primera pasada a ciegas. */
  setLoggerHistoria(app.log)
  await iniciarMuestreo(driver, { log: app.log })

  // Los agentes empiezan a vigilar en cuanto el servidor acepta conexiones.
  startAgents(driver, { log: app.log })

  /* El último en arrancar: late sobre lo que los demás ya dejaron puesto. */
  iniciarLatido({ log: app.log })

  if (!c.privacy.redact) {
    app.log.warn('AI_REDACT=false: los literales de las consultas viajarán sin tapar')
  }
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
