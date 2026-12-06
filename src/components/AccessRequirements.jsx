import { useState } from 'react'
import { Check, Copy, Eye, Info, KeyRound, Network, ShieldAlert } from 'lucide-react'
import { Button, CodeBlock, Modal } from './ui.jsx'
import {
  ENGINES,
  RED_COMUN,
  accessRequirements,
  reglasComoTexto,
} from '../lib/accessRequirements.js'
import { viz } from '../lib/theme.js'

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        } catch {
          /* portapapeles bloqueado: no rompemos la vista */
        }
      }}
      className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11px] text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  )
}

function Section({ title, icon: Icon, color, children, action }) {
  return (
    <section className="border-b border-line px-5 py-4 last:border-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">
          {Icon && <Icon size={12} style={{ color }} aria-hidden="true" />}
          {title}
        </h4>
        {action}
      </div>
      {children}
    </section>
  )
}

/** El puerto primero: es lo que mira quien aplica la regla. */
function ReglasDeRed({ titulo, reglas }) {
  return (
    <div className="mb-4 last:mb-0">
      <p className="mb-1.5 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">
        {titulo}
      </p>
      <ul className="space-y-2">
        {reglas.map((r) => (
          <li
            key={`${r.puerto}-${r.hacia}`}
            className="flex flex-col gap-0.5 sm:flex-row sm:gap-3"
          >
            <code className="shrink-0 font-mono text-[11.5px] text-code sm:w-24">
              {r.puerto}
            </code>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] text-ink">
                {r.desde} <span className="text-ink-3">&rarr;</span> {r.hacia}
              </p>
              <p className="text-[11.5px] leading-relaxed text-ink-3">{r.porque}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function AccessRequirements({ engine = 'postgres', onClose }) {
  const [active, setActive] = useState(engine)
  const req = accessRequirements[active]

  return (
    <Modal
      size="xl"
      icon={KeyRound}
      iconColor={viz.series[0]}
      title="Permisos necesarios para monitorear"
      subtitle="Todo lo que lee la herramienta es de solo lectura. Entrégale esto a tu DBA."
      onClose={onClose}
      footer={<Button onClick={onClose}>Cerrar</Button>}
    >
      {/* Selector de motor */}
      <div className="flex gap-1 border-b border-line px-5 py-3">
        {ENGINES.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => setActive(e.id)}
            aria-pressed={active === e.id}
            className={`min-h-8 cursor-pointer rounded-lg px-3 text-[11.5px] font-medium transition-colors duration-150 ${
              active === e.id
                ? 'bg-elevated text-ink'
                : 'text-ink-3 hover:bg-hover hover:text-ink-2'
            }`}
          >
            {e.label}
          </button>
        ))}
      </div>

      <Section
        title={`Usuario de solo lectura · ${req.label}`}
        icon={Eye}
        color={viz.status.good}
        action={<CopyButton text={req.grants} />}
      >
        <CodeBlock code={req.grants} />
      </Section>

      <Section title="Qué lee la herramienta" icon={Info} color={viz.series[0]}>
        <ul className="space-y-2">
          {req.objects.map((o) => (
            <li key={o.name} className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
              <code className="shrink-0 font-mono text-[11.5px] text-code sm:w-80">
                {o.name}
              </code>
              <span className="text-[12px] leading-relaxed text-ink-3">{o.why}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Reglas de red"
        icon={Network}
        color={viz.series[2]}
        action={<CopyButton text={reglasComoTexto(active)} />}
      >
        <p className="mb-3 text-[12px] leading-relaxed text-ink-2">
          {req.network.resumen}
        </p>

        <ReglasDeRed titulo="Entrada" reglas={RED_COMUN.entrada} />
        <ReglasDeRed titulo="Hacia la base de datos" reglas={req.network.reglas} />
        <ReglasDeRed titulo="Salida a internet" reglas={RED_COMUN.salida} />

        <p className="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-3">
          No hace falta ninguna entrada desde la base hacia el servidor de monitoreo:
          la conexión siempre la abre Sentinel. Si redes te la ofrece, no la aceptes
          — es superficie que nadie usa.
        </p>

        {req.network.notas.length > 0 && (
          <ul className="mt-3 space-y-2">
            {req.network.notas.map((n, i) => (
              <li key={i} className="flex gap-2.5 text-[12px] leading-relaxed text-ink-2">
                <span
                  className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-3"
                  aria-hidden="true"
                />
                {n}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={req.write.title}
        icon={ShieldAlert}
        color={viz.status.warning}
        action={<CopyButton text={req.write.grants} />}
      >
        <CodeBlock code={req.write.grants} />
        <p className="mt-2 text-[12px] leading-relaxed text-ink-3">{req.write.note}</p>
      </Section>

      <Section title="A tener en cuenta" icon={Info} color={viz.status.warning}>
        <ul className="space-y-2">
          {req.notes.map((n, i) => (
            <li key={i} className="flex gap-2.5 text-[12px] leading-relaxed text-ink-2">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
              {n}
            </li>
          ))}
        </ul>
      </Section>
    </Modal>
  )
}
