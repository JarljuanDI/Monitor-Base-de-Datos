import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Carga un recurso del backend y lo mantiene fresco.
 *
 * Distingue tres momentos que suelen confundirse:
 *
 * - `loading` — la **primera** carga. No hay nada que enseñar todavía, así que
 *   corresponde un esqueleto.
 * - `stale`   — un refresco sobre datos que ya están en pantalla. Aquí NO va
 *   esqueleto: se mantiene lo anterior con menos opacidad. Parpadear la
 *   pantalla entera cada pocos segundos es peor que esperar.
 * - `error`   — falló. Si había datos previos se conservan y el error se
 *   muestra encima; perder lo que ya funcionaba no ayuda a nadie.
 *
 * El sondeo se detiene cuando la pestaña está oculta: nadie está mirando.
 */
export function useResource(fetcher, { pollMs = 0, enabled = true, deps = [] } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(enabled)
  const [stale, setStale] = useState(false)

  const abortRef = useRef(null)
  const mounted = useRef(true)
  const hasData = useRef(false)

  const load = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    if (hasData.current) setStale(true)
    else setLoading(true)

    try {
      const result = await fetcher(controller.signal)
      if (!mounted.current || controller.signal.aborted) return
      setData(result)
      setError(null)
      hasData.current = true
    } catch (err) {
      if (err.name === 'AbortError' || !mounted.current) return
      setError(err)
    } finally {
      /* Una petición abortada NO apaga `loading`: hay otra en camino. Si se
         apagara, quedaría el trío imposible (sin carga, sin datos, sin error)
         y la vista intentaría pintar null. */
      if (mounted.current && !controller.signal.aborted) {
        setLoading(false)
        setStale(false)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    mounted.current = true
    if (!enabled) {
      setLoading(false)
      return () => {
        mounted.current = false
      }
    }

    load()

    let timer = null
    const start = () => {
      if (pollMs > 0 && !timer) timer = setInterval(load, pollMs)
    }
    const stop = () => {
      if (timer) {
        clearInterval(timer)
        timer = null
      }
    }

    const onVisibility = () => (document.hidden ? stop() : (load(), start()))

    start()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      mounted.current = false
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      abortRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, pollMs, enabled])

  return { data, error, loading, stale, reload: load }
}
