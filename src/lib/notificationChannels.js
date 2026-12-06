/**
 * Canales de notificación.
 *
 * Los campos marcados `secret: true` NUNCA se devuelven al navegador: el
 * backend guarda el valor y la UI solo sabe si está configurado o no. Por eso
 * un secreto ya guardado se muestra como «configurado» y se reemplaza, nunca
 * se lee.
 *
 * Las notas de cada canal son las que ahorran media hora de prueba y error.
 */

export const CHANNELS = [
  {
    id: 'smtp',
    name: 'Correo (SMTP)',
    icon: 'mail',
    blurb: 'Alertas por correo a una lista de destinatarios.',
    fields: [
      { key: 'host', label: 'Servidor', placeholder: 'smtp.tuempresa.com', width: 'full' },
      {
        key: 'port',
        label: 'Puerto',
        placeholder: '587',
        type: 'number',
        hint: '587 con STARTTLS, 465 con SSL implícito',
      },
      {
        key: 'security',
        label: 'Seguridad',
        type: 'select',
        options: [
          { value: 'starttls', label: 'STARTTLS' },
          { value: 'ssl', label: 'SSL / TLS' },
          { value: 'none', label: 'Sin cifrado' },
        ],
      },
      { key: 'user', label: 'Usuario', placeholder: 'alertas@tuempresa.com' },
      { key: 'password', label: 'Contraseña', secret: true },
      {
        key: 'from',
        label: 'Remitente',
        placeholder: 'Sentinel DB <alertas@tuempresa.com>',
        width: 'full',
      },
      {
        key: 'to',
        label: 'Destinatarios',
        placeholder: 'dba@tuempresa.com, guardia@tuempresa.com',
        width: 'full',
        hint: 'Separados por coma',
      },
    ],
    notes: [
      'Si la cuenta tiene verificación en dos pasos, casi siempre hace falta una contraseña de aplicación, no la del usuario.',
      'El puerto 25 suele estar bloqueado en la salida de la mayoría de las nubes.',
      'Conviene que el remitente sea un buzón real del dominio: si no, SPF y DKIM mandan las alertas a spam.',
    ],
  },

  {
    id: 'gchat',
    name: 'Google Chat',
    icon: 'chat',
    blurb: 'Mensajes a un espacio del equipo.',
    fields: [
      {
        key: 'webhook',
        label: 'URL del webhook del espacio',
        placeholder: 'https://chat.googleapis.com/v1/spaces/AAAA.../messages?key=...&token=...',
        secret: true,
        width: 'full',
      },
      {
        key: 'thread',
        label: 'Agrupar por hilo',
        type: 'select',
        options: [
          { value: 'incident', label: 'Un hilo por incidente' },
          { value: 'none', label: 'Mensajes sueltos' },
        ],
        hint: 'Agrupar evita inundar el espacio durante un incidente largo',
      },
    ],
    notes: [
      'Se crea en el espacio: Apps y webhooks → Gestionar webhooks → Añadir webhook.',
      'La clave y el token van dentro de la propia URL, así que la URL entera es un secreto: quien la tenga puede publicar en ese espacio.',
      'Solo funciona en espacios, no en mensajes directos.',
    ],
  },

  {
    id: 'telegram',
    name: 'Telegram',
    icon: 'send',
    blurb: 'Mensajes a un chat o grupo de guardia.',
    fields: [
      {
        key: 'token',
        label: 'Token del bot',
        placeholder: '123456789:AA...',
        secret: true,
        width: 'full',
      },
      {
        key: 'chatId',
        label: 'Chat ID',
        placeholder: '-1001234567890',
        hint: 'Los grupos llevan ID negativo',
      },
      {
        key: 'silent',
        label: 'Modo',
        type: 'select',
        options: [
          { value: 'loud', label: 'Con sonido' },
          { value: 'silent', label: 'Silencioso' },
        ],
      },
    ],
    notes: [
      'El token lo entrega @BotFather al crear el bot.',
      'Para enviar a un grupo hay que añadir el bot al grupo primero; si no, Telegram responde 403.',
      'El chat ID se obtiene llamando a getUpdates después de escribirle al bot una vez.',
    ],
  },

  {
    id: 'sms',
    name: 'SMS',
    icon: 'phone',
    blurb: 'Para lo que no puede esperar a que alguien mire el chat.',
    fields: [
      {
        key: 'provider',
        label: 'Proveedor',
        type: 'select',
        options: [
          { value: 'twilio', label: 'Twilio' },
          { value: 'messagebird', label: 'MessageBird' },
          { value: 'custom', label: 'HTTP propio' },
        ],
      },
      { key: 'accountId', label: 'Account SID', placeholder: 'AC...' },
      { key: 'authToken', label: 'Auth token', secret: true },
      { key: 'from', label: 'Número de origen', placeholder: '+56 9 ...' },
      {
        key: 'to',
        label: 'Destinatarios',
        placeholder: '+56 9 ..., +56 9 ...',
        width: 'full',
        hint: 'Separados por coma',
      },
    ],
    notes: [
      'Cada mensaje cuesta dinero: reserva este canal para severidad crítica y activa el antirruido.',
      'Los 160 caracteres se agotan rápido: va la severidad y el título, y nada más.',
      'En Chile hay que registrar el remitente ante el operador para evitar el filtrado.',
    ],
  },

  {
    id: 'webhook',
    name: 'Webhook genérico',
    icon: 'webhook',
    blurb: 'Para PagerDuty, Opsgenie, Slack o lo que tengas montado.',
    fields: [
      {
        key: 'url',
        label: 'URL',
        placeholder: 'https://events.pagerduty.com/v2/enqueue',
        width: 'full',
      },
      {
        key: 'method',
        label: 'Método',
        type: 'select',
        options: [
          { value: 'POST', label: 'POST' },
          { value: 'PUT', label: 'PUT' },
        ],
      },
      {
        key: 'authHeader',
        label: 'Cabecera Authorization',
        secret: true,
        hint: 'Se envía tal cual en cada petición',
      },
      {
        key: 'template',
        label: 'Cuerpo',
        type: 'textarea',
        width: 'full',
        hint: 'Variables disponibles: {{severidad}} {{titulo}} {{detalle}} {{agente}} {{instancia}} {{hora}} {{enlace}}',
      },
    ],
    notes: [
      'La respuesta se considera entregada solo con un 2xx.',
      'Ante un corte de red o un 5xx: tres reintentos (1 s, 5 s, 25 s) y después se marca como fallida. Un 401 o un 404 no se reintentan, porque no se arreglan solos.',
      'El tiempo máximo de espera es de 10 segundos por intento.',
    ],
  },
]

/** Plantilla por defecto del webhook genérico. */
export const DEFAULT_WEBHOOK_TEMPLATE = `{
  "severity": "{{severidad}}",
  "summary": "{{titulo}}",
  "detail": "{{detalle}}",
  "source": "{{agente}}",
  "instance": "{{instancia}}",
  "timestamp": "{{hora}}",
  "link": "{{enlace}}"
}`

/** Fuentes que pueden disparar una notificación. */
export const SOURCES = [
  { id: 'locks', label: 'Bloqueos y deadlocks', agent: 'Vigía de bloqueos' },
  { id: 'performance', label: 'Latencia y recursos', agent: 'Vigía de rendimiento' },
  { id: 'queries', label: 'Consultas lentas', agent: 'Vigía de consultas' },
  { id: 'storage', label: 'Almacenamiento y FRA', agent: 'Vigía de almacenamiento' },
  { id: 'availability', label: 'Caída de la instancia', agent: 'Sonda de conexión' },
]

export const SEVERITIES = [
  { value: 'critical', label: 'Solo crítico' },
  { value: 'warning', label: 'Atención y crítico' },
  { value: 'all', label: 'Todo' },
  { value: 'off', label: 'No notificar' },
]
