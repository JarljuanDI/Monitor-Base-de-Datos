import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Consume un stream SSE del backend.
 *
 * Por qué EventSource y no `fetch` con lector: reconecta solo cuando se cae
 * la conexión, que es justo lo que hace falta en una pantalla que alguien
 * deja abierta toda la tarde.
 *
 * Pausar **cierra** la conexión, no la silencia. Un stream que sigue
 * llegando mientras nadie lo mira gasta conexión en el navegador y consultas
 * en la base: pausar tiene que dejar de costar.
 *
 * Estados: `connecting` · `live` · `reconnecting` · `paused`
 */
export function useEventStream(url, { paused = false, max = 60, bucketMs = 2000, window: win = 36 } = {}) {
  const [events, setEvents] = useState([])
  const [throughput, setThroughput] = useState([])
  const [total, setTotal] = useState(0)

  /* Solo el estado de la conexión vive en el estado; «pausado» se deriva,
     porque no es algo que diga la conexión sino el usuario. */
  const [conn, setConn] = useState('connecting')
  const status = paused ? 'paused' : conn

  const bucket = useRef(0)
  const source = useRef(null)

  const reset = useCallback(() => {
    setEvents([])
    setThroughput([])
    setTotal(0)
    bucket.current = 0
  }, [])

  useEffect(() => {
    if (paused) return

    const es = new EventSource(url)
    source.current = es

    es.addEventListener('ready', () => setConn('live'))

    es.addEventListener('activity', (e) => {
      let item
      try {
        item = JSON.parse(e.data)
      } catch {
        return
      }
      bucket.current += 1
      setConn('live')
      setEvents((prev) => [{ ...item, at: new Date(item.at) }, ...prev].slice(0, max))
      setTotal((n) => n + 1)
    })

    /* EventSource reintenta solo; el evento `error` avisa de la caída. Si el
       navegador ya está reintentando (readyState 0) lo decimos así, no como
       un fallo definitivo. */
    es.onerror = () => {
      setConn(es.readyState === EventSource.CLOSED ? 'connecting' : 'reconnecting')
    }

    /* El caudal se muestrea aquí: el valor se captura ANTES del setState,
       porque el updater corre en el render siguiente, cuando el contador ya
       estaría en cero. */
    const sampler = setInterval(() => {
      const n = bucket.current
      bucket.current = 0
      const t = new Date().toTimeString().slice(3, 8)
      setThroughput((prev) => [...prev, { t, n }].slice(-win))
    }, bucketMs)

    return () => {
      clearInterval(sampler)
      es.close()
      source.current = null
      /* La siguiente conexión arranca desde cero, no heredando «live». */
      setConn('connecting')
    }
  }, [url, paused, max, bucketMs, win])

  return { events, throughput, status, total, reset }
}
