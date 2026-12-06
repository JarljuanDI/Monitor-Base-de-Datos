import { Fragment, useState } from 'react'
import { Check, Copy, Play } from 'lucide-react'

/**
 * Renderizador Markdown mínimo pensado para respuestas de un LLM:
 * encabezados, listas, énfasis, código inline y bloques de código con
 * acciones. Evita una dependencia extra y mantiene el bundle pequeño.
 */

/* ----------------------------- inline ----------------------------- */

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g

function renderInline(text, keyPrefix) {
  return text.split(INLINE).map((part, i) => {
    const key = `${keyPrefix}-${i}`
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={key} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={key}
          className="rounded bg-elevated px-1 py-0.5 font-mono text-[11px] text-code"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="text-ink-2 italic">
          {part.slice(1, -1)}
        </em>
      )
    }
    return <Fragment key={key}>{part}</Fragment>
  })
}

/* --------------------------- code block --------------------------- */

function CodeBlock({ code, lang, onApply }) {
  const [copied, setCopied] = useState(false)
  const isSql = lang === 'sql'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* el portapapeles puede estar bloqueado; no rompemos la vista */
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-elevated px-3 py-1.5">
        <span className="font-mono text-[10px] tracking-wider text-ink-3 uppercase">
          {lang || 'texto'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={copy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11px] text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          {isSql && onApply && (
            <button
              type="button"
              onClick={() => onApply(code)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-accent-text transition-colors duration-150 hover:bg-accent/15 hover:text-ink"
            >
              <Play size={12} />
              Aplicar script
            </button>
          )}
        </div>
      </div>
      {/* El panel es estrecho: envolver el SQL se lee mejor que un scroll lateral */}
      <pre className="px-3 py-2.5">
        <code className="font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap text-code-fg">
          {code}
        </code>
      </pre>
    </div>
  )
}

/* ---------------------------- document ---------------------------- */

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line)
const isTableDivider = (line) => /^\s*\|[\s:|-]+\|\s*$/.test(line)
const splitRow = (line) =>
  line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

function renderBlock(chunk, index) {
  const lines = chunk.split('\n')
  const nodes = []
  let list = null
  let listOrdered = false
  let table = null

  const flushTable = () => {
    if (!table?.length) {
      table = null
      return
    }
    const [head, ...body] = table
    nodes.push(
      <div
        key={`tb-${index}-${nodes.length}`}
        className="my-3 overflow-x-auto rounded-lg border border-line"
      >
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-elevated">
              {head.map((c, i) => (
                <th
                  key={i}
                  scope="col"
                  className="px-3 py-2 text-[10.5px] font-semibold tracking-wider text-ink-3 uppercase"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, r) => (
              <tr key={r} className="border-b border-line last:border-0">
                {row.map((c, i) => (
                  <td key={i} className="px-3 py-2 text-[12px] leading-relaxed text-ink-2">
                    {renderInline(c, `td-${index}-${r}-${i}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    )
    table = null
  }

  const flushList = () => {
    if (!list) return
    const Tag = listOrdered ? 'ol' : 'ul'
    nodes.push(
      <Tag
        key={`l-${index}-${nodes.length}`}
        className={`my-2 space-y-1.5 pl-5 text-[13px] leading-relaxed text-ink-2 ${
          listOrdered ? 'list-decimal' : 'list-disc'
        } marker:text-ink-3`}
      >
        {list.map((item, i) => (
          <li key={i}>{renderInline(item, `li-${index}-${i}`)}</li>
        ))}
      </Tag>,
    )
    list = null
  }

  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    const key = `${index}-${i}`

    if (!line.trim()) {
      flushList()
      flushTable()
      return
    }

    if (isTableRow(line)) {
      flushList()
      if (!isTableDivider(line)) {
        table = table ?? []
        table.push(splitRow(line))
      }
      return
    }
    flushTable()

    const bullet = line.match(/^\s*[-*]\s+(.*)$/)
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/)

    if (bullet || numbered) {
      const ordered = Boolean(numbered)
      if (list && ordered !== listOrdered) flushList()
      listOrdered = ordered
      list = list ?? []
      list.push((bullet ?? numbered)[1])
      return
    }

    flushList()

    if (line.startsWith('### ')) {
      nodes.push(
        <h4
          key={key}
          className="mt-4 mb-1.5 text-[11px] font-semibold tracking-wider text-ink-3 uppercase"
        >
          {line.slice(4)}
        </h4>,
      )
      return
    }
    if (line.startsWith('## ')) {
      nodes.push(
        <h3 key={key} className="mt-4 mb-1.5 text-sm font-semibold text-ink first:mt-0">
          {line.slice(3)}
        </h3>,
      )
      return
    }
    if (line.startsWith('# ')) {
      nodes.push(
        <h3 key={key} className="mt-4 mb-1.5 text-sm font-semibold text-ink first:mt-0">
          {line.slice(2)}
        </h3>,
      )
      return
    }

    nodes.push(
      <p key={key} className="my-2 text-[13px] leading-relaxed text-ink-2">
        {renderInline(line, key)}
      </p>,
    )
  })

  flushList()
  flushTable()
  return nodes
}

export default function Markdown({ content, onApply, className = '' }) {
  if (!content) return null

  // Separar por vallas de código; los índices impares son bloques de código.
  const parts = content.split(/```/)

  return (
    <div className={className}>
      {parts.map((part, i) => {
        if (i % 2 === 1) {
          const nl = part.indexOf('\n')
          const lang = nl === -1 ? part.trim() : part.slice(0, nl).trim()
          const code = nl === -1 ? '' : part.slice(nl + 1).replace(/\n+$/, '')
          return <CodeBlock key={`c-${i}`} code={code} lang={lang} onApply={onApply} />
        }
        return <Fragment key={`t-${i}`}>{renderBlock(part, i)}</Fragment>
      })}
    </div>
  )
}
