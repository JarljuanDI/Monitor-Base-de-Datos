/**
 * Qué hay que pedirle al DBA para poder monitorear, por motor.
 *
 * Todo lo que lee la herramienta es de solo lectura. Las acciones que
 * escriben (cerrar una sesión, aplicar un script) se listan aparte, porque
 * necesitan un permiso adicional que mucha gente no querrá conceder.
 */

/**
 * Lo que hay que abrir en el cortafuegos, y que no se le pide al DBA sino a
 * la gente de redes. Son dos solicitudes distintas, a dos equipos distintos,
 * y olvidar la segunda es lo que suele dejar un despliegue a medias.
 *
 * La regla que gobierna todo esto: **Sentinel siempre abre la conexión**.
 * Nunca hace falta una entrada desde la base hacia el servidor de
 * monitoreo, y si alguien de redes la ofrece, no la aceptes: es superficie
 * que no se usa.
 */
export const RED_COMUN = {
  entrada: [
    {
      desde: 'Red de usuarios',
      hacia: 'Servidor Sentinel',
      puerto: 'TCP 443',
      porque: 'La interfaz web. Es lo único que necesitan tus compañeros',
    },
    {
      desde: 'Internet',
      hacia: 'Servidor Sentinel',
      puerto: 'TCP 80',
      porque:
        'Solo si usas Let\'s Encrypt: por ahí valida el dominio. Con un ' +
        'certificado interno o propio, no hace falta',
    },
  ],
  salida: [
    {
      desde: 'Servidor Sentinel',
      hacia: 'Servicio del latido (healthchecks.io u otro)',
      puerto: 'TCP 443',
      porque: 'Avisa si Sentinel se cae. Sin esto, su caída es silenciosa',
    },
    {
      desde: 'Servidor Sentinel',
      hacia: 'api.anthropic.com',
      puerto: 'TCP 443',
      porque: 'Solo si usas el diagnóstico con IA. Sin esto el resto funciona igual',
    },
    {
      desde: 'Servidor Sentinel',
      hacia: 'Tu servidor SMTP',
      puerto: 'TCP 587 o 465',
      porque: 'Alertas por correo. El 25 suele estar bloqueado en la salida',
    },
    {
      desde: 'Servidor Sentinel',
      hacia: 'api.telegram.org · api.twilio.com · tu webhook',
      puerto: 'TCP 443',
      porque: 'Solo los canales de alerta que vayas a usar',
    },
  ],
}

/**
 * Las reglas en texto plano, para pegarlas en un ticket de redes.
 *
 * Quien las aplica no va a abrir esta pantalla: le llega un correo o una
 * incidencia. Que se pueda copiar entero, con el porqué de cada línea,
 * ahorra la ronda de preguntas.
 */
export function reglasComoTexto(engineId) {
  const req = accessRequirements[engineId]
  if (!req?.network) return ''

  const bloque = (titulo, reglas) =>
    [
      titulo,
      ...reglas.flatMap((r) => [
        `  ${r.puerto.padEnd(14)} ${r.desde} -> ${r.hacia}`,
        `  ${' '.repeat(14)} ${r.porque}`,
        '',
      ]),
    ].join('\n')

  return [
    `Reglas de red para Sentinel DB - ${req.label}`,
    '',
    req.network.resumen,
    '',
    bloque('ENTRADA (hacia el servidor de monitoreo)', RED_COMUN.entrada),
    bloque('HACIA LA BASE DE DATOS', req.network.reglas),
    bloque('SALIDA A INTERNET (solo lo que vayas a usar)', RED_COMUN.salida),
    'NO hace falta ninguna entrada desde la base hacia el servidor de',
    'monitoreo: la conexion siempre la abre Sentinel.',
    '',
    ...req.network.notas.map((n) => `* ${n}`),
  ].join('\n')
}

export const ENGINES = [
  { id: 'postgres', label: 'PostgreSQL' },
  { id: 'oracle', label: 'Oracle' },
  { id: 'mysql', label: 'MySQL / MariaDB' },
  { id: 'sqlserver', label: 'SQL Server' },
]

export const accessRequirements = {
  postgres: {
    label: 'PostgreSQL 10+',
    grants: `-- Usuario de solo lectura para monitoreo
CREATE ROLE sentinel_ro LOGIN PASSWORD '<definir>';

-- Ver TODAS las sesiones y sus consultas, no solo las propias.
-- pg_monitor agrupa pg_read_all_stats, pg_read_all_settings
-- y pg_stat_scan_tables.
GRANT pg_monitor TO sentinel_ro;

-- Conexión a cada base que se vaya a monitorear
GRANT CONNECT ON DATABASE prod_sales TO sentinel_ro;

-- Histórico de consultas agregado por patrón (una sola vez)
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;`,
    objects: [
      { name: 'pg_stat_activity', why: 'Sesiones, estado, consulta actual y tiempo de espera' },
      { name: 'pg_locks + pg_blocking_pids()', why: 'Cadena de bloqueos: quién espera a quién' },
      { name: 'pg_stat_statements', why: 'Histórico agregado por patrón: llamadas, media, p95' },
      { name: 'pg_stat_database', why: 'Conexiones, commits, rollbacks, deadlocks' },
      { name: 'pg_stat_user_tables', why: 'Seq scans y tuplas muertas (bloat)' },
      { name: 'pg_database_size() / pg_total_relation_size()', why: 'Tamaño de bases, tablas e índices' },
      { name: 'pg_tablespace + pg_ls_waldir()', why: 'Tablespaces y ocupación del WAL' },
      { name: 'pg_settings', why: 'max_connections, work_mem, timeouts' },
    ],
    network: {
      resumen: 'Un solo destino: el host de la base, en el puerto 5432.',
      reglas: [
        {
          desde: 'Servidor Sentinel',
          hacia: 'Host de PostgreSQL',
          puerto: 'TCP 5432',
          porque: 'Toda la lectura va por aquí',
        },
      ],
      notas: [
        'Si el host es una réplica en modo lectura, sirve igual: todo lo que consulta la herramienta está disponible en una standby.',
        'Con PgBouncer en medio, apunta al puerto del pooler, pero en modo `session`: las vistas de estadísticas no funcionan bien en modo `transaction`.',
      ],
    },
    write: {
      title: 'Solo si quieres cerrar sesiones desde la herramienta',
      grants: `GRANT pg_signal_backend TO sentinel_ro;`,
      note: 'Habilita pg_terminate_backend() sobre sesiones de otros usuarios. Sin esto, la acción «Cerrar sesión» queda deshabilitada.',
    },
    notes: [
      'El rol pg_monitor existe desde PostgreSQL 10. En versiones anteriores hay que conceder los permisos uno por uno.',
      "pg_stat_statements requiere shared_preload_libraries = 'pg_stat_statements' y reinicio del servidor.",
      'Sin pg_monitor, pg_stat_activity oculta el texto de las consultas de otros usuarios.',
    ],
  },

  oracle: {
    label: 'Oracle 12c+ (RAC)',
    grants: `-- En multitenant, crear el usuario DENTRO del PDB que se va a vigilar.
-- Para un usuario común a todo el CDB, el nombre debe empezar por C##.
CREATE USER sentinel_ro IDENTIFIED BY "<definir>";
GRANT CREATE SESSION TO sentinel_ro;

-- La vía corta: cubre todas las vistas de abajo de una vez.
GRANT SELECT_CATALOG_ROLE TO sentinel_ro;

-- La vía estricta, si tu política no admite el rol completo.
-- Son GV$ y no V$ a propósito: en RAC, V$ solo enseña el nodo al que te
-- conectas, y vigilar un cluster viendo un solo nodo es peor que no
-- vigilarlo, porque la pantalla dice «todo bien» con autoridad.
GRANT SELECT ON GV_$INSTANCE        TO sentinel_ro;
GRANT SELECT ON GV_$SESSION         TO sentinel_ro;
GRANT SELECT ON GV_$SQLAREA         TO sentinel_ro;
GRANT SELECT ON GV_$SYSMETRIC       TO sentinel_ro;
GRANT SELECT ON GV_$SYSSTAT         TO sentinel_ro;
GRANT SELECT ON GV_$OSSTAT          TO sentinel_ro;
GRANT SELECT ON GV_$RESOURCE_LIMIT  TO sentinel_ro;
GRANT SELECT ON V_$RECOVERY_FILE_DEST  TO sentinel_ro;
GRANT SELECT ON V_$RECOVERY_AREA_USAGE TO sentinel_ro;
GRANT SELECT ON V_$PARAMETER        TO sentinel_ro;
GRANT SELECT ON DBA_OBJECTS         TO sentinel_ro;
GRANT SELECT ON DBA_TABLESPACES     TO sentinel_ro;
GRANT SELECT ON DBA_DATA_FILES      TO sentinel_ro;
GRANT SELECT ON DBA_FREE_SPACE      TO sentinel_ro;
GRANT SELECT ON DBA_SEGMENTS        TO sentinel_ro;

-- Solo si el almacenamiento es ASM:
GRANT SELECT ON V_$ASM_DISKGROUP    TO sentinel_ro;`,
    objects: [
      { name: 'GV$INSTANCE', why: 'Qué nodos del cluster hay y cuáles están abiertos' },
      { name: 'GV$SESSION', why: 'Sesiones, esperas, bloqueos y la fila en disputa' },
      { name: 'GV$SQLAREA', why: 'Consultas lentas y el SQL que ejecuta cada sesión' },
      { name: 'GV$SYSMETRIC', why: 'Latencia media, CPU del host y carga, por nodo' },
      { name: 'GV$OSSTAT', why: 'Memoria física y libre del servidor' },
      { name: 'GV$SYSSTAT', why: 'Contador acumulado de deadlocks' },
      { name: 'GV$RESOURCE_LIMIT', why: 'Sesiones en uso contra el límite configurado' },
      { name: 'DBA_OBJECTS', why: 'Nombre de la tabla bloqueada, vía row_wait_obj#' },
      { name: 'DBA_TABLESPACES, DBA_DATA_FILES, DBA_FREE_SPACE', why: 'Ocupación y margen de autoextend' },
      { name: 'DBA_SEGMENTS', why: 'Tamaño de tablas e índices' },
      { name: 'V$RECOVERY_FILE_DEST, V$RECOVERY_AREA_USAGE', why: 'Tamaño, uso y desglose de la FRA' },
      { name: 'V$PARAMETER', why: 'Retención de flashback configurada' },
      { name: 'V$ASM_DISKGROUP', why: 'Diskgroups de ASM, si lo usas' },
    ],
    network: {
      resumen:
        'En RAC NO basta con abrir el SCAN. El listener del SCAN redirige al ' +
        'cliente a la VIP de un nodo, así que hay que abrir también cada VIP.',
      reglas: [
        {
          desde: 'Servidor Sentinel',
          hacia: 'SCAN del cluster (suelen ser 3 IPs)',
          puerto: 'TCP 1521',
          porque: 'La conexión inicial. Resuelve a varias IPs por turnos',
        },
        {
          desde: 'Servidor Sentinel',
          hacia: 'VIP de CADA nodo del cluster',
          puerto: 'TCP 1521',
          porque:
            'El SCAN redirige aquí. Sin esto, la conexión funciona a veces ' +
            'y falla otras, según a qué nodo te manden',
        },
        {
          desde: 'Servidor Sentinel',
          hacia: 'DNS corporativo',
          puerto: 'TCP/UDP 53',
          porque:
            'El SCAN y las VIP se entregan como nombres: si no resuelven, ' +
            'la redirección falla aunque el puerto esté abierto',
        },
      ],
      notas: [
        'La trampa clásica de RAC: abrir solo el SCAN. La conexión parece funcionar en las pruebas y falla en producción de forma intermitente, porque el listener reparte entre nodos y solo uno está abierto. Si ves que conecta una de cada tres veces, es esto.',
        'El driver va en modo thin: habla el protocolo directamente, sin Oracle Instant Client. No hace falta abrir nada más ni instalar nada en el servidor.',
        'No se usa ONS ni FAN, así que no hacen falta sus puertos (6200 y similares).',
        'Comprueba la ruta antes de desplegar, desde el servidor: `nc -vz scan.tuempresa.cl 1521` y lo mismo contra cada VIP.',
      ],
    },
    write: {
      title: 'Solo si quieres cerrar sesiones desde la herramienta',
      grants: `GRANT ALTER SYSTEM TO sentinel_ro;
-- Habilita: ALTER SYSTEM KILL SESSION '<sid>,<serial>,@<inst>' IMMEDIATE;
-- El @inst no es opcional en RAC: sin él, Oracle busca ese SID en el nodo
-- al que estás conectado y puede matar una sesión distinta que tenga el
-- mismo número en otro nodo.`,
      note: 'ALTER SYSTEM es un permiso amplio y no se puede acotar más. Si tu política no lo admite, deja ALLOW_KILL_SESSION en false y usa la herramienta solo para diagnosticar.',
    },
    notes: [
      'Licencia: este driver NO consulta V$ACTIVE_SESSION_HISTORY ni ninguna DBA_HIST_* (AWR y ASH). Son Diagnostics Pack, se facturan aparte y Oracle audita su uso. El precio de esa decisión es que no hay percentiles ni máximo por ejecución: esos campos van vacíos en vez de inventados.',
      'En RAC el identificador de una sesión es instancia:sid:serial, porque un SID solo es único dentro de su nodo. La interfaz enseña el SID y, al lado, de qué nodo viene.',
      'La FRA es la causa más común de una parada por disco lleno en Oracle: cuando se llena, la base deja de archivar redo y se detiene.',
      'El porcentaje de bloat se deja vacío a propósito: calcularlo bien exige DBMS_SPACE o estadísticas frescas, y la fórmula rápida suele dar números que no son.',
    ],
  },

  mysql: {
    label: 'MySQL 8 / MariaDB 10.5+',
    grants: `CREATE USER 'sentinel_ro'@'%' IDENTIFIED BY '<definir>';

-- PROCESS es lo que permite ver las consultas de OTROS usuarios
GRANT SELECT, PROCESS, REPLICATION CLIENT ON *.* TO 'sentinel_ro'@'%';
GRANT SELECT ON performance_schema.* TO 'sentinel_ro'@'%';
GRANT SELECT ON sys.* TO 'sentinel_ro'@'%';

FLUSH PRIVILEGES;`,
    objects: [
      { name: 'performance_schema.events_statements_summary_by_digest', why: 'Histórico agregado por patrón (el digest ya está normalizado)' },
      { name: 'performance_schema.threads', why: 'Sesiones activas con su consulta actual' },
      { name: 'information_schema.PROCESSLIST', why: 'Estado y tiempo de cada conexión' },
      { name: 'performance_schema.data_locks, data_lock_waits', why: 'Bloqueos de fila y quién los retiene' },
      { name: 'sys.innodb_lock_waits', why: 'Vista legible de la cadena de bloqueos' },
      { name: 'performance_schema.global_status', why: 'Conexiones, queries por segundo, buffer pool' },
      { name: 'information_schema.TABLES', why: 'Tamaño de tablas e índices' },
      { name: 'information_schema.INNODB_TABLESPACES', why: 'Ocupación de tablespaces' },
    ],
    network: {
      resumen: 'Un solo destino: el host de la base, en el puerto 3306.',
      reglas: [
        {
          desde: 'Servidor Sentinel',
          hacia: 'Host de MySQL / MariaDB',
          puerto: 'TCP 3306',
          porque: 'Toda la lectura va por aquí',
        },
      ],
      notas: [
        'El usuario se crea con `@\'%\'` o acotado a la IP del servidor de monitoreo. Lo segundo es mejor y no cuesta más.',
      ],
    },
    write: {
      title: 'Solo si quieres cerrar sesiones desde la herramienta',
      grants: `-- MySQL 8
GRANT CONNECTION_ADMIN ON *.* TO 'sentinel_ro'@'%';
-- MySQL 5.7 / MariaDB
GRANT SUPER ON *.* TO 'sentinel_ro'@'%';`,
      note: 'Habilita KILL sobre conexiones de otros usuarios.',
    },
    notes: [
      'performance_schema debe estar activo (performance_schema = ON en my.cnf). Viene activo por defecto desde MySQL 5.6.',
      'Sin el privilegio PROCESS solo se ven las propias conexiones.',
      'MariaDB no tiene todas las tablas data_locks de MySQL 8: ahí se usa information_schema.INNODB_LOCKS.',
    ],
  },

  sqlserver: {
    label: 'SQL Server 2016+',
    grants: `CREATE LOGIN sentinel_ro WITH PASSWORD = '<definir>';
CREATE USER  sentinel_ro FOR LOGIN sentinel_ro;

-- Acceso a las vistas de administración dinámica
GRANT VIEW SERVER STATE    TO sentinel_ro;
GRANT VIEW ANY DEFINITION  TO sentinel_ro;
GRANT CONNECT ANY DATABASE TO sentinel_ro;

-- SQL Server 2022+ permite un permiso más acotado:
-- GRANT VIEW SERVER PERFORMANCE STATE TO sentinel_ro;`,
    objects: [
      { name: 'sys.dm_exec_sessions, dm_exec_requests', why: 'Sesiones y peticiones en curso' },
      { name: 'sys.dm_exec_sql_text(), dm_exec_query_plan()', why: 'Texto y plan de cada consulta' },
      { name: 'sys.dm_exec_query_stats', why: 'Métricas acumuladas por plan' },
      { name: 'sys.dm_tran_locks, dm_os_waiting_tasks', why: 'Bloqueos y cadena de espera' },
      { name: 'sys.query_store_runtime_stats', why: 'Histórico de rendimiento (Query Store)' },
      { name: 'sys.dm_os_performance_counters, dm_os_sys_info', why: 'CPU, memoria y configuración del host' },
      { name: 'sys.database_files, dm_db_file_space_used', why: 'Tamaño y crecimiento de archivos de datos y log' },
    ],
    network: {
      resumen:
        'El 1433 basta para una instancia por defecto. Con instancias con ' +
        'nombre, el puerto es dinámico y hay que resolverlo.',
      reglas: [
        {
          desde: 'Servidor Sentinel',
          hacia: 'Host de SQL Server',
          puerto: 'TCP 1433',
          porque: 'Instancia por defecto',
        },
        {
          desde: 'Servidor Sentinel',
          hacia: 'Host de SQL Server',
          puerto: 'UDP 1434',
          porque:
            'Solo con instancias con nombre: el SQL Browser dice en qué ' +
            'puerto escucha cada una',
        },
      ],
      notas: [
        'Si la instancia tiene nombre, lo más limpio es fijarle un puerto estático y abrir solo ese: así no hace falta el UDP 1434 ni depender del SQL Browser.',
        'En un Always On con varias réplicas, abre el listener y también cada réplica: igual que en RAC, la conexión puede acabar en cualquiera de ellas.',
      ],
    },
    write: {
      title: 'Solo si quieres cerrar sesiones desde la herramienta',
      grants: `GRANT ALTER ANY CONNECTION TO sentinel_ro;
-- Habilita: KILL <session_id>;`,
      note: 'Sin este permiso la acción «Cerrar sesión» queda deshabilitada.',
    },
    notes: [
      'VIEW SERVER STATE es a nivel de instancia: se concede una vez, no por base de datos.',
      'Query Store debe estar activo por base de datos para tener histórico: ALTER DATABASE ... SET QUERY_STORE = ON.',
      'En Azure SQL Database el permiso equivalente es VIEW DATABASE STATE, concedido dentro de cada base.',
    ],
  },
}
