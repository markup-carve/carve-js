// renderDiff: the `<ins>` and `<del>` markers around inline text, blocks and table cells.
import { indentHtml } from './render-diff-layout.ts'

const OPEN_INS = '<ins class="carve-diff">'
const OPEN_DEL = '<del class="carve-diff">'
const CLOSE_INS = '</ins>'
const CLOSE_DEL = '</del>'

export function markInline(kind: 'old' | 'new', html: string): string {
  if (html === '') return ''
  return `${kind === 'old' ? OPEN_DEL : OPEN_INS}${html}${kind === 'old' ? CLOSE_DEL : CLOSE_INS}`
}

export function hasMarks(html: string): boolean {
  return html.includes(OPEN_INS) || html.includes(OPEN_DEL)
}

/** An empty side (a block that renders nothing) writes no line. */
export function replacedBlock(before: string, after: string): string {
  return [blockMarker('old', before), blockMarker('new', after)].filter(Boolean).join('\n')
}

export function blockMarker(kind: 'old' | 'new', html: string, depth = 0): string {
  if (html === '') return ''
  const open = kind === 'old' ? OPEN_DEL : OPEN_INS
  const close = kind === 'old' ? CLOSE_DEL : CLOSE_INS
  const indent = '  '.repeat(depth)
  return `${indent}${open}\n${indentHtml(html, 1)}\n${indent}${close}`
}

export function markRowCells(html: string, kind: 'old' | 'new'): string {
  return html.replace(/(<t[dh]\b[^>]*>)(.*?)(<\/t[dh]>)/gs,
    (_whole, open: string, body: string, close: string) => open + markCellContent(kind, body) + close)
}

function markCellContent(kind: 'old' | 'new', body: string): string {
  return body === '' ? (kind === 'old' ? OPEN_DEL + CLOSE_DEL : OPEN_INS + CLOSE_INS) : markInline(kind, body)
}

export function markedCell(html: string, kind: 'old' | 'new'): string {
  return html.replace(/^(<t[dh]\b[^>]*>)(.*?)(<\/t[dh]>)$/s,
    (_whole, open: string, body: string, close: string) => open + markCellContent(kind, body) + close)
}
