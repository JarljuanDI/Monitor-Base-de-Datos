import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Guarda en el backend sin botón de «Guardar».
 *
 * Espera a que el usuario deje de mover el deslizador o de escribir y recién
 * entonces manda UNA petición, en vez de una por pulsación.
 *
 * Expone el estado del guardado a propósito: «se guardó» y «falló» tienen que
 * verse. Un formulario que no dice nada deja a quien lo usa sin saber si su
 * cambio sobrevive a cerrar la pestaña.
 *
 * @param {(payload: unknown) => Promise<unknown>} save
 * @returns {{push: Function, pushNow: Function, status: 'idle'|'saving'|'saved'|'error', error: Error|null}}
 */
export function useAutosave(save, { delay = 700 } = {}) {
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState(null)

  const timer = useRef(null)
  const clear = useRef(null)
  const mounted = useRef(true)
  const saveRef = useRef(save)

  useEffect(() => {
    saveRef.current = save
  })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
      clearTimeout(clear.current)
    }
  }, [])

  const run = useCallback(async (payload) => {
    setStatus('saving')
    setError(null)
    try {
      await saveRef.current(payload)
      if (!mounted.current) return
      setStatus('saved')
      /* El «guardado» se apaga solo: dejarlo fijo en pantalla hace que dos
         minutos después parezca que confirma el cambio que acabas de hacer. */
      clearTimeout(clear.current)
      clear.current = setTimeout(() => mounted.current && setStatus('idle'), 2500)
    } catch (err) {
      if (!mounted.current) return
      setError(err)
      setStatus('error')
    }
  }, [])

  /** Encola el guardado; cada llamada nueva cancela la anterior. */
  const push = useCallback(
    (payload) => {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => run(payload), delay)
    },
    [run, delay],
  )

  /** Para acciones discretas (un interruptor, una casilla): sin espera. */
  const pushNow = useCallback(
    (payload) => {
      clearTimeout(timer.current)
      return run(payload)
    },
    [run],
  )

  return { push, pushNow, status, error }
}
