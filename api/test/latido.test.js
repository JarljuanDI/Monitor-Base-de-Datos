import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { cuerpoLatido, estadoLatido, urlDelLatido } from '../src/latido.js'

/**
 * El latido es la única alerta que Sentinel no puede darse a sí mismo, así
 * que conviene que su lógica esté bien. Se probó separándola del envío: lo
 * contrario sería esperar cuatro minutos con un cronómetro cada vez que se
 * toca algo.
 */

const SEGUNDO = 1000
const intervaloMs = 15 * SEGUNDO // la cadencia por defecto del muestreador
const ahora = 1_700_000_000_000

describe('cuándo late y cuándo avisa', () => {
  it('al arrancar todavía no se puede opinar', () => {
    assert.equal(
      estadoLatido({ ultimoIntentoTs: null, intervaloMs, ahora }),
      'arrancando',
      'sin un intento previo no hay nada que juzgar; avisar aquí sería una falsa alarma en cada despliegue',
    )
  })

  it('un muestreo reciente es señal de que el bucle gira', () => {
    assert.equal(estadoLatido({ ultimoIntentoTs: ahora - 5 * SEGUNDO, intervaloMs, ahora }), 'ok')
  })

  it('aguanta hasta cuatro ciclos perdidos antes de dar la alarma', () => {
    /* Un ciclo que se retrasa un poco pasa constantemente: la base tarda,
       el host va cargado. Avisar al primero sería ruido, y el ruido acaba
       en que nadie mira las alertas. */
    const justoDentro = ahora - (4 * intervaloMs - SEGUNDO)
    const justoFuera = ahora - (4 * intervaloMs + SEGUNDO)

    assert.equal(estadoLatido({ ultimoIntentoTs: justoDentro, intervaloMs, ahora }), 'ok')
    assert.equal(estadoLatido({ ultimoIntentoTs: justoFuera, intervaloMs, ahora }), 'atascado')
  })

  it('con la base caída NO se calla: eso ya lo avisa Sentinel por su cuenta', () => {
    /* Es la distinción que justifica todo esto. Si la base no responde, el
       muestreador sigue intentándolo y este marcador se refresca; lo que se
       queda viejo es la última muestra, que aquí no se mira. Tirar la
       alarma externa por una base caída duplicaría el aviso y haría dudar
       de cuál de los dos es el problema. */
    assert.equal(
      estadoLatido({ ultimoIntentoTs: ahora - 2 * SEGUNDO, intervaloMs, ahora }),
      'ok',
    )
  })

  it('el intervalo manda: con un muestreo lento, el margen crece con él', () => {
    const lento = 5 * 60 * SEGUNDO
    const hace10min = ahora - 10 * 60 * SEGUNDO
    assert.equal(estadoLatido({ ultimoIntentoTs: hace10min, intervaloMs: lento, ahora }), 'ok')
    assert.equal(estadoLatido({ ultimoIntentoTs: hace10min, intervaloMs, ahora }), 'atascado')
  })
})

describe('a dónde se llama', () => {
  it('normal va a la URL tal cual', () => {
    assert.equal(urlDelLatido('https://hc.example/abc', 'ok'), 'https://hc.example/abc')
  })

  it('atascado añade /fail', () => {
    assert.equal(urlDelLatido('https://hc.example/abc', 'atascado'), 'https://hc.example/abc/fail')
  })

  it('una barra final de más no produce una doble barra', () => {
    assert.equal(urlDelLatido('https://hc.example/abc/', 'atascado'), 'https://hc.example/abc/fail')
  })
})

describe('qué se cuenta en el latido', () => {
  const agentes = [
    { id: 'locks', running: true, lastError: null },
    { id: 'performance', running: true, lastError: 'ORA-00942' },
    { id: 'storage', running: false, lastError: null },
  ]

  it('dice cuántos agentes vigilan de cuántos hay', () => {
    const c = cuerpoLatido({ estado: 'ok', ultimoIntentoTs: ahora, agentes, ahora })
    assert.equal(c.agentesVigilando, '2 de 3')
  })

  it('lleva el error de los agentes que fallan, para no entrar a buscarlo', () => {
    const c = cuerpoLatido({ estado: 'ok', ultimoIntentoTs: ahora, agentes, ahora })
    assert.deepEqual(c.agentesConError, [{ id: 'performance', error: 'ORA-00942' }])
  })

  it('un agente pausado no cuenta como fallo', () => {
    const c = cuerpoLatido({
      estado: 'ok',
      ultimoIntentoTs: ahora,
      agentes: [{ id: 'storage', running: false, lastError: 'algo' }],
      ahora,
    })
    assert.deepEqual(c.agentesConError, [], 'pausarlo fue una decisión humana, no una avería')
  })

  it('dice hace cuánto fue el último muestreo', () => {
    const c = cuerpoLatido({ estado: 'ok', ultimoIntentoTs: ahora - 42 * SEGUNDO, agentes, ahora })
    assert.equal(c.segundosDesdeElUltimoMuestreo, 42)
  })

  it('sin ningún muestreo todavía, lo dice en vez de poner cero', () => {
    const c = cuerpoLatido({ estado: 'arrancando', ultimoIntentoTs: null, agentes, ahora })
    assert.equal(c.segundosDesdeElUltimoMuestreo, null)
  })

  it('no revienta sin agentes', () => {
    const c = cuerpoLatido({ estado: 'ok', ultimoIntentoTs: ahora, ahora })
    assert.equal(c.agentesVigilando, '0 de 0')
  })
})
