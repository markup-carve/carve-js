// carve#7237: parse5 splits nested anchors. A temporary span keeps the Djot link tree intact until the HTML importer
// receives its parsed DOM; restoring the anchor there preserves both destinations and reference carriers.
import type { HTMLRenderer, Link } from '@markup-carve/djot-importer'
import type { DefaultTreeAdapterTypes as Html } from 'parse5'
import { isElement } from './html-dom.ts'
import { append } from '../../src/append.ts'

export interface NestedLinks {
  render: (node: Link, renderer: HTMLRenderer, original: () => string) => string
  restore: (nodes: Html.ChildNode[]) => void
}

/** A marker absent from authored input, so it cannot change an authored span. */
function markerFor(input: string): string {
  const base = 'data-carve-djot-nested-link'
  if (!input.toLowerCase().includes(base)) return base
  for (let index = 0; ; index++) {
    const name = `${base}-${index}`
    if (!input.toLowerCase().includes(name)) return name
  }
}

export function djotNestedLinks(input: string, unresolved: (node: Link) => boolean,
  restoredHeading: (node: Link) => boolean): NestedLinks {
  let marker: string | undefined
  const pending: boolean[] = []
  let carried = false
  const render = (node: Link, _renderer: HTMLRenderer, original: () => string): string => {
    const nested = pending.length > 0
    pending.push(false)
    try {
      let html = original()
      const hasUnresolvedChild = pending.at(-1)!
      if (hasUnresolvedChild && node.reference !== undefined && !restoredHeading(node) && html.startsWith('<a ')) {
        const key = node.reference.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
        // C2-I-072 keys a collapsed Carve reference by its written text, which includes unresolved inner brackets.
        // Djot keys it by plain text. A full reference keeps the resolved outer destination on native readback.
        html = `<a data-carve-ref="${key}"${html.slice(2)}`
      }
      if (!nested || !html.startsWith('<a ') || !html.endsWith('</a>')) return html
      carried = true
      marker ??= markerFor(input)
      return `<span ${marker}${html.slice(2, -4)}</span>`
    } finally {
      const within = pending.pop()!
      if (pending.length > 0 && (within || unresolved(node))) pending[pending.length - 1] = true
    }
  }
  const restore = (nodes: Html.ChildNode[]): void => {
    if (!carried || marker === undefined) return
    const pending = [...nodes]
    while (pending.length > 0) {
      const node = pending.pop()!
      if (!isElement(node)) continue
      append(pending, node.childNodes)
      const at = node.attrs.findIndex(attribute => attribute.name === marker)
      if (at < 0 || node.tagName !== 'span') continue
      node.attrs.splice(at, 1)
      node.tagName = 'a'
      node.nodeName = 'a'
    }
  }
  return { render, restore }
}
