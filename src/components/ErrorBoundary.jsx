import { Component } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from './ui.jsx'
import { viz } from '../lib/theme.js'

/**
 * Un fallo al pintar una vista no debe dejar la aplicación en blanco.
 *
 * Sin esto, un `null` inesperado en Almacenamiento se lleva por delante la
 * barra lateral, la barra superior y el resto del dashboard: justo cuando
 * alguien está mirando un incidente. Aquí el fallo queda contenido en la
 * zona de contenido y el resto sigue en pie.
 *
 * Tiene que ser una clase: React no ofrece esto en hooks. Al cambiar de vista
 * se remonta con una `key`, que es como se reinicia sin tocar el ciclo de
 * vida.
 */
export default class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div
        role="alert"
        className="card-depth rounded-(--radius-card) p-6"
        style={{ borderColor: `${viz.status.critical}3d` }}
      >
        <p className="text-[14px] font-semibold text-ink">Esta vista falló al dibujarse</p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
          El resto del dashboard sigue funcionando. Cambia de vista o reintenta.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-plane px-3 py-2.5">
          <code className="font-mono text-[11.5px] text-code-fg">
            {error.message}
          </code>
        </pre>
        <Button
          variant="primary"
          icon={RefreshCw}
          className="mt-4"
          onClick={() => this.setState({ error: null })}
        >
          Reintentar
        </Button>
      </div>
    )
  }
}
