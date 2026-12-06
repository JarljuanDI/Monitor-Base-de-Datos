import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  mapearActividad,
  mapearAlmacenamiento,
  mapearConsultasLentas,
  mapearMetricas,
  mapearSesiones,
  parseOracleUrl,
  partesDeId,
  sentenciaKill,
} from '../src/drivers/oracle.js'

/**
 * Pruebas del driver de Oracle sin un Oracle.
 *
 * No hay instancia contra la que probar, así que se prueba lo que no la
 * necesita: la transformación de filas a lo que pinta la interfaz. Esto NO
 * valida el SQL —para eso está `npm run probar:oracle` contra una base de
 * verdad—, pero sí la mitad del driver donde están los errores más
 * probables y los más molestos de depurar a distancia.
 *
 * Las filas de ejemplo tienen la forma exacta que devuelven las vistas con
 * los alias del driver.
 */

/** Una fila de gv$session con lo mínimo, para no repetirlo en cada caso. */
const sesion = (over = {}) => ({
  instId: 1,
  sid: 100,
  serial: 7,
  user: 'APP',
  host: '10.0.0.1',
  program: 'sqlplus',
  status: 'ACTIVE',
  state: 'WAITING',
  event: 'enq: TX - row lock contention',
  waitClass: 'Application',
  blockingInstance: null,
  blockingSession: null,
  lastCallEt: 12,
  sqlId: 'abc',
  lockedTable: null,
  sql: 'UPDATE orders SET x = 1',
  ...over,
})

/* ================================================================== */

describe('sesiones', () => {
  it('compone el identificador con instancia, sid y serial', () => {
    const [s] = mapearSesiones([sesion({ instId: 2, sid: 345, serial: 12 })])
    assert.equal(s.id, '2:345:12')
    assert.equal(s.pid, 345)
    assert.equal(s.instance, 2)
    assert.equal(s.label, 'SID')
  })

  it('resuelve un bloqueo dentro del mismo nodo', () => {
    const filas = [
      sesion({ sid: 100, serial: 1 }),
      sesion({ sid: 200, serial: 2, blockingInstance: 1, blockingSession: 100 }),
    ]
    const [bloqueador, victima] = mapearSesiones(filas)

    assert.equal(victima.state, 'Locked')
    assert.equal(victima.waitFor, '1:100:1')
    assert.deepEqual(bloqueador.blocks, ['1:200:2'])
  })

  it('resuelve un bloqueo ENTRE nodos distintos', () => {
    // El caso que justifica usar gv$ y no v$: el bloqueador está en otro nodo.
    const filas = [
      sesion({ instId: 1, sid: 100, serial: 1 }),
      sesion({ instId: 2, sid: 900, serial: 5, blockingInstance: 1, blockingSession: 100 }),
    ]
    const [bloqueador, victima] = mapearSesiones(filas)

    assert.equal(victima.waitFor, '1:100:1')
    assert.deepEqual(bloqueador.blocks, ['2:900:5'])
  })

  it('no confunde dos sesiones con el mismo SID en nodos distintos', () => {
    /* La razón de ser de todo el identificador compuesto. Si el cruce se
       hiciera solo por SID, la víctima del nodo 2 apuntaría al bloqueador
       equivocado — y «cerrar la sesión» mataría a quien no era. */
    const filas = [
      sesion({ instId: 1, sid: 100, serial: 1, user: 'NODO_UNO' }),
      sesion({ instId: 2, sid: 100, serial: 2, user: 'NODO_DOS' }),
      sesion({ instId: 2, sid: 500, serial: 9, blockingInstance: 2, blockingSession: 100 }),
    ]
    const [, delNodoDos, victima] = mapearSesiones(filas)

    assert.equal(victima.waitFor, '2:100:2', 'debe apuntar al del nodo 2, no al del nodo 1')
    assert.deepEqual(delNodoDos.blocks, ['2:500:9'])
    assert.equal(mapearSesiones(filas)[0].blocks, undefined, 'el del nodo 1 no bloquea a nadie')
  })

  it('si no viene blocking_instance, el bloqueador está en el mismo nodo', () => {
    const filas = [
      sesion({ instId: 3, sid: 100, serial: 1 }),
      sesion({ instId: 3, sid: 200, serial: 2, blockingInstance: null, blockingSession: 100 }),
    ]
    const [, victima] = mapearSesiones(filas)
    assert.equal(victima.waitFor, '3:100:1')
  })

  it('deja waitFor vacío si el bloqueador no está en la lista', () => {
    /* Puede pasar: lo cortó el FETCH FIRST, o es una sesión de sistema que
       el WHERE descarta. Inventar un id sería peor que no dar ninguno. */
    const [victima] = mapearSesiones([
      sesion({ sid: 200, serial: 2, blockingInstance: 1, blockingSession: 999 }),
    ])
    assert.equal(victima.waitFor, undefined)
    assert.equal(victima.state, 'Locked', 'sigue estando bloqueada aunque no sepamos por quién')
  })

  it('una sesión INACTIVE es Idle, y una bloqueada es Locked aunque esté ACTIVE', () => {
    const filas = [
      sesion({ sid: 1, serial: 1, status: 'INACTIVE' }),
      sesion({ sid: 2, serial: 2, status: 'ACTIVE' }),
      sesion({ sid: 3, serial: 3, status: 'ACTIVE', blockingSession: 1, blockingInstance: 1 }),
    ]
    const [a, b, c] = mapearSesiones(filas)
    assert.equal(a.state, 'Idle')
    assert.equal(b.state, 'Active')
    assert.equal(c.state, 'Locked')
  })

  it('no enseña como espera un evento de la clase Idle', () => {
    const [s] = mapearSesiones([
      sesion({ waitClass: 'Idle', event: 'SQL*Net message from client' }),
    ])
    assert.equal(s.waitEvent, undefined)
  })

  it('acepta números que lleguen como texto', () => {
    // oracledb puede devolver NUMBER como cadena según cómo se configure.
    const [s] = mapearSesiones([sesion({ instId: '2', sid: '345', serial: '12', lastCallEt: '90' })])
    assert.equal(s.id, '2:345:12')
    assert.equal(s.duration, 90)
  })
})

/* ================================================================== */

describe('métricas', () => {
  const metrica = (name, value, instId = 1) => ({ instId, name, value, unit: '' })

  it('convierte centisegundos por llamada a milisegundos', () => {
    const r = mapearMetricas({ metricas: [metrica('SQL Service Response Time', 2.5)] })
    assert.equal(r.current.mean, 25)
  })

  it('promedia la CPU entre nodos en vez de sumarla', () => {
    /* Tres nodos al 60 % son un cluster al 60 %, no al 180 %. */
    const r = mapearMetricas({
      metricas: [
        metrica('Host CPU Utilization (%)', 60, 1),
        metrica('Host CPU Utilization (%)', 60, 2),
        metrica('Host CPU Utilization (%)', 60, 3),
      ],
    })
    assert.equal(r.current.cpu, 60)
  })

  it('calcula la memoria usada a partir de la física y la libre', () => {
    const r = mapearMetricas({
      osstat: [
        { instId: 1, name: 'PHYSICAL_MEMORY_BYTES', value: 100 },
        { instId: 1, name: 'FREE_MEMORY_BYTES', value: 25 },
      ],
    })
    assert.equal(r.current.mem, 75)
  })

  it('deja la memoria vacía si la plataforma no publica FREE_MEMORY_BYTES', () => {
    const r = mapearMetricas({
      osstat: [{ instId: 1, name: 'PHYSICAL_MEMORY_BYTES', value: 100 }],
    })
    assert.equal(r.current.mem, null, 'vacío, no cero: cero diría que no se usa memoria')
  })

  it('una métrica que no viene queda vacía, no en cero', () => {
    const r = mapearMetricas({ metricas: [] })
    assert.equal(r.current.mean, null)
    assert.equal(r.current.cpu, null)
  })

  it('no promete percentiles ni máximo, que exigirían Diagnostics Pack', () => {
    const r = mapearMetricas({})
    assert.equal(r.current.p95, null)
    assert.equal(r.current.max, null)
  })

  it('no revienta sin ninguna fila', () => {
    const r = mapearMetricas()
    assert.equal(r.series.length, 1)
    assert.equal(r.current.connections, null)
  })

  it('toma conexiones y límite de los contadores', () => {
    const r = mapearMetricas({
      base: [{ connections: 184, sessionsLimit: 500, blocked: 2, deadlocks: 7 }],
    })
    assert.equal(r.current.connections, 184)
    assert.equal(r.current.maxConnections, 500)
    assert.equal(r.current.blocked, 2)
    assert.equal(r.current.deadlocks, 7)
  })
})

/* ================================================================== */

describe('consultas lentas', () => {
  it('saca la media en milisegundos de los microsegundos acumulados', () => {
    const [q] = mapearConsultasLentas([{ id: 'a', pattern: 'SELECT 1', calls: 4, elapsedUs: 8000 }])
    assert.equal(q.avgMs, 2)
  })

  it('sin llamadas no inventa una media', () => {
    const [q] = mapearConsultasLentas([{ id: 'a', pattern: 'x', calls: 0, elapsedUs: 0 }])
    assert.equal(q.avgMs, null, 'dividir por cero daría Infinity y rompería la gráfica')
  })

  it('normaliza los espacios del texto de la consulta', () => {
    const [q] = mapearConsultasLentas([
      { id: 'a', pattern: '  SELECT\n   *\n  FROM   dual  ', calls: 1, elapsedUs: 1000 },
    ])
    assert.equal(q.pattern, 'SELECT * FROM dual')
  })
})

/* ================================================================== */

describe('almacenamiento', () => {
  it('el total de un tablespace es su máximo con autoextend', () => {
    /* Un tablespace al 100 % de su tamaño actual pero que puede crecer
       hasta el triple no es una urgencia. */
    const r = mapearAlmacenamiento({
      tablespaces: [{ name: 'USERS', usedGB: 9, totalGB: 10, maxGB: 30, files: 2 }],
    })
    assert.equal(r.tablespaces[0].totalGB, 30)
  })

  it('sin autoextend se queda con el tamaño actual', () => {
    const r = mapearAlmacenamiento({
      tablespaces: [{ name: 'USERS', usedGB: 9, totalGB: 10, maxGB: 0, files: 1 }],
    })
    assert.equal(r.tablespaces[0].totalGB, 10)
  })

  it('reparte la FRA entre sus componentes según el porcentaje', () => {
    const GB = 1024 ** 3
    const r = mapearAlmacenamiento({
      fra: [{ limitBytes: 100 * GB, usedBytes: 40 * GB, reclaimableBytes: 10 * GB }],
      fraUso: [
        { name: 'ARCHIVED LOG', pctUsed: 30 },
        { name: 'BACKUP PIECE', pctUsed: 10 },
      ],
      retencion: [{ minutes: 2880 }],
    })
    assert.equal(r.fra.totalGB, 100)
    assert.equal(r.fra.usedGB, 40)
    assert.equal(r.fra.retentionDays, 2)
    assert.deepEqual(r.fra.components, [
      { name: 'ARCHIVED LOG', gb: 30 },
      { name: 'BACKUP PIECE', gb: 10 },
    ])
  })

  it('sin FRA configurada devuelve null y la interfaz omite la tarjeta', () => {
    assert.equal(mapearAlmacenamiento({}).fra, null)
  })

  it('no inventa un porcentaje de bloat', () => {
    const r = mapearAlmacenamiento({
      largest: [{ name: 'APP.ORDERS', type: 'table', sizeGB: 12 }],
    })
    assert.equal(r.largest[0].bloatPct, null)
  })

  it('convierte los diskgroups de ASM en volúmenes', () => {
    const r = mapearAlmacenamiento({
      asm: [{ name: 'DATA', totalGB: 500, usedGB: 320, state: 'MOUNTED', type: 'NORMAL' }],
    })
    assert.deepEqual(r.volumes, [
      { name: 'DATA', usedGB: 320, totalGB: 500, mount: 'ASM NORMAL' },
    ])
  })
})

/* ================================================================== */

describe('cerrar sesión', () => {
  it('compone la sentencia con el nodo', () => {
    assert.equal(
      sentenciaKill(partesDeId('2:345:12')),
      "ALTER SYSTEM KILL SESSION '345,12,@2' IMMEDIATE",
    )
  })

  it('acepta un identificador bien formado', () => {
    assert.deepEqual(partesDeId('1:2:3'), { inst: '1', sid: '2', serial: '3' })
  })

  it('rechaza todo lo que no sean tres enteros', () => {
    /* `ALTER SYSTEM` no admite parámetros enlazados: la sentencia se compone
       con texto, así que esta validación es la única defensa que queda. */
    const malos = [
      "1:1:1' OR '1'='1",
      '1:1:1; DROP TABLE orders',
      '1:1:1 IMMEDIATE--',
      '1:-1:1',
      '1:1',
      '1:1:1:1',
      '1: 1:1',
      'a:b:c',
      '',
      null,
      undefined,
      '1:1:1\n',
    ]
    for (const m of malos) {
      assert.equal(partesDeId(m), null, `debería rechazar ${JSON.stringify(m)}`)
    }
  })
})

/* ================================================================== */

describe('URL de conexión', () => {
  it('separa usuario, clave y cadena de conexión', () => {
    const c = parseOracleUrl('oracle://sentinel_ro:secreto@scan.ejemplo.local:1521/PRODSRV')
    assert.deepEqual(c, {
      user: 'sentinel_ro',
      password: 'secreto',
      connectString: 'scan.ejemplo.local:1521/PRODSRV',
    })
  })

  it('usa 1521 si no se indica puerto', () => {
    const c = parseOracleUrl('oracle://u:p@host/SRV')
    assert.equal(c.connectString, 'host:1521/SRV')
  })

  it('descodifica los caracteres escapados de la contraseña', () => {
    // Una clave con @ o / rompe la URL si no se escapa; al llegar aquí
    // tiene que volver a su forma original.
    const c = parseOracleUrl('oracle://u:cla%40ve%2Fx@host:1521/SRV')
    assert.equal(c.password, 'cla@ve/x')
  })

  it('exige host y servicio', () => {
    assert.throws(() => parseOracleUrl('oracle://u:p@host'), /host y servicio/)
  })
})

/* ================================================================== */

describe('actividad en vivo', () => {
  it('marca como bloqueo el evento de una sesión que espera', () => {
    const [e] = mapearActividad([
      { instId: 2, sid: 1, user: 'APP', sql: 'UPDATE x', lastCallEt: 3, blockingSession: 99 },
    ])
    assert.equal(e.kind, 'lock')
    assert.equal(e.db, 'nodo 2')
    assert.equal(e.ms, 3000)
  })

  it('una sesión que no espera es una consulta normal', () => {
    const [e] = mapearActividad([
      { instId: 1, sid: 1, user: 'APP', sql: 'SELECT 1', lastCallEt: 0, blockingSession: null },
    ])
    assert.equal(e.kind, 'query')
  })
})
