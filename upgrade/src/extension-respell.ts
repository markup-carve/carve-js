/** U-423 to U-425 and U-449: source forms of 0.1 host extensions, when the caller names those hosts. */
import map from '../../data/upgrade-map.json' with { type: 'json' }
import { carveToHtml, parse as parseOld, semanticSpan as oldSemanticSpan, wikilinks as oldWikilinks } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { wikilinks } from '../../extensions/inline/wikilinks.ts'
import { semanticSpan } from '../../extensions/inline/semantic-span.ts'
import { withExtensions } from '../../src/extensions/standard/bundle.ts'
import { compareHtmlExact } from './compare.ts'
import { applyEdits, selectEdits, type Edit } from './edits.ts'
import { type Node01, utf16Positions } from './engines.ts'
import { recordOf, type ReportRecord } from './report.ts'
import { lineOf, readLines, type Lines } from './source.ts'
import { FORMER_SEMANTIC_NAMES, semanticAttributeKeyEdits, semanticNameFormEnd } from '../../src/semantic-name-form.ts'

export type RegisteredExtension = 'wikilinks' | 'samp'

const meaning = new Map(map.source.filter(row => ['U-423', 'U-424', 'U-425', 'U-449'].includes(row.id))
  .map(row => [row.id, row.meaning02]))

function walk(node: Node01, found: Node01[]): void {
  if (node.pos !== undefined) found.push(node)
  for (const value of Object.values(node)) {
    if (!Array.isArray(value)) continue
    for (const item of value as unknown[]) {
      if (item !== null && typeof item === 'object' && 'type' in item && typeof item.type === 'string') {
        walk(item as Node01, found)
      }
    }
  }
}

// The form-specific predicates below keep unrelated host and core nodes out of the rewrite.
function semanticChildren(node: Node01): readonly Node01[] {
  return Array.isArray(node.content) ? node.content : []
}

function startsWithInlineFootnote(node: Node01): boolean {
  if (node.type !== 'inline_extension' || typeof node.name !== 'string' || node.pos === undefined) return false
  const first = semanticChildren(node)[0]
  return first?.type === 'inline_footnote' && first.pos?.startOffset === node.pos.startOffset + node.name.length + 2
}

function withheldByFootnote(node: Node01, ranges: readonly Node01[]): boolean {
  const pos = node.pos
  if (pos === undefined) return false
  return ranges.some(parent => parent.pos !== undefined && pos.startOffset >= parent.pos.startOffset
    && pos.endOffset <= parent.pos.endOffset)
}

function semanticRespelling(node: Node01, original: string,
  registered: readonly RegisteredExtension[]): { id: string, text: string, end: number } | undefined {
  if (!registered.includes('samp') || node.type !== 'inline_extension' || typeof node.name !== 'string'
    || node.pos === undefined) return undefined
  if (startsWithInlineFootnote(node)) return undefined
  const bodyEnd = (semanticChildren(node).at(-1)?.pos?.endOffset ?? node.pos.startOffset + node.name.length + 2)
    - node.pos.startOffset
  const end = semanticNameFormEnd(original, 0, original.length, node.name, bodyEnd, true)
  if (end === undefined) return undefined
  const body = original.slice(node.name.length + 2, end - 1)
  const leadingEscape = original.startsWith('^', node.name.length + 2) ? '\\' : ''
  return { id: node.name === 'samp' ? 'U-425' : 'U-449',
    text: `[${leadingEscape}${body}]{${node.name}}`, end }
}

function respelling(node: Node01, original: string,
  registered: readonly RegisteredExtension[]): { id: string, text: string, end: number } | undefined {
  if (registered.includes('wikilinks') && node.type === 'link' && original.startsWith('[[') && original.endsWith(']]')) {
    return { id: original.includes('|') ? 'U-424' : 'U-423', text: `:wiki[${original.slice(2, -2)}]`, end: original.length }
  }
  return semanticRespelling(node, original, registered)
}

function unescapedAt(source: string, at: number): boolean {
  let before = at - 1
  while (source[before] === '\\') before--
  return (at - 1 - before) % 2 === 0
}

function bareCaretBefore(source: string, start: number): boolean {
  return source[start - 1] === '^' && unescapedAt(source, start - 1)
}

function coordinateCaretEdits(edits: Edit[]): void {
  const escapedCarets = new Set(edits.filter(edit => edit.text === '\\^').map(edit => edit.start))
  for (const edit of edits) {
    if (edit.text === '[\\' && escapedCarets.has(edit.end)) edit.text = '['
  }
}

function adjacentBracketText(content: readonly Node01[], index: number, source: string,
  converted: ReadonlySet<number>): Node01 | undefined {
  const text = content[index]
  const next = content[index + 1]
  return text?.type === 'text' && text.pos !== undefined && next?.pos !== undefined
    && text.pos.endOffset === next.pos.startOffset && converted.has(next.pos.startOffset)
    && source[text.pos.endOffset - 1] === ']' ? text : undefined
}

function pushBracketEscapes(text: Node01, source: string, edits: Edit[]): void {
  if (text.pos === undefined) return
  for (let at = text.pos.startOffset; at < text.pos.endOffset; at++) {
    if ((source[at] === '[' || source[at] === ']') && unescapedAt(source, at)) {
      edits.push({ start: at, end: at, text: '\\', entry: 'U-449', sequence: edits.length })
    }
  }
}

function escapeAdjacentTextBrackets(nodes: readonly Node01[], source: string, edits: Edit[]): void {
  const converted = new Set(edits.filter(edit => edit.text === '[' || edit.text === '[\\').map(edit => edit.start))
  for (const node of nodes) {
    if (node.type !== 'inline_extension') continue
    const content = semanticChildren(node)
    for (let index = 0; index + 1 < content.length; index++) {
      const text = adjacentBracketText(content, index, source, converted)
      if (text !== undefined) pushBracketEscapes(text, source, edits)
    }
  }
}

function pushSemanticAttributeEdits(source: string, at: number, entry: string, edits: Edit[]): void {
  for (const edit of semanticAttributeKeyEdits(source, at)) {
    edits.push({ ...edit, entry, sequence: edits.length })
  }
}

function footnoteReports(nodes: readonly Node01[], lines: Lines): ReportRecord[] {
  return nodes.flatMap(node => {
    if (node.pos === undefined) return []
    const start = node.pos.startOffset
    return [{ entry: 'upgrade-mismatch', class: 'mismatch', line: lineOf(lines, start),
      range: { startOffset: start, endOffset: node.pos.endOffset },
      message: 'a leading inline footnote inside a 0.1 semantic extension has no equivalent 0.2 source form' }]
  })
}

export function respellExtensions(source: string, registered: readonly RegisteredExtension[]): {
  output: string, records: ReportRecord[]
} {
  if (registered.length === 0) return { output: source, records: [] }
  const old = registered.flatMap(name => name === 'wikilinks' ? [oldWikilinks()] : [oldSemanticSpan()])
  const nodes: Node01[] = []
  walk(utf16Positions(source, parseOld(source, { positions: true, extensions: old }) as Node01), nodes)
  const withheld = registered.includes('samp')
    ? nodes.filter(node => typeof node.name === 'string'
      && (FORMER_SEMANTIC_NAMES.has(node.name) || node.name === 'cite') && startsWithInlineFootnote(node)) : []
  const edits: Edit[] = []
  const lines = readLines(source)
  const records = footnoteReports(withheld, lines)
  for (const node of nodes.filter(candidate => !withheldByFootnote(candidate, withheld))) {
    const start = node.pos!.startOffset
    const end = node.pos!.endOffset
    const original = source.slice(start, end)
    const change = respelling(node, original, registered)
    if (change === undefined) continue
    if (node.type === 'inline_extension' && typeof node.name === 'string') {
      if (bareCaretBefore(source, start)) edits.push({ start: start - 1, end: start, text: '\\^',
        entry: change.id, sequence: edits.length })
      const openEnd = start + node.name.length + 2
      edits.push({ start, end: openEnd, text: source[openEnd] === '^' ? '[\\' : '[',
        entry: change.id, sequence: edits.length })
      edits.push({ start: start + change.end - 1, end: start + change.end,
        text: `]{${node.name}}`, entry: change.id, sequence: edits.length })
      pushSemanticAttributeEdits(source, start + change.end, change.id, edits)
    } else edits.push({ start, end: start + change.end, text: change.text, entry: change.id, sequence: edits.length })
    records.push(recordOf(change.id, lineOf(lines, start), meaning.get(change.id) ?? 'standard extension source respelled'))
  }
  coordinateCaretEdits(edits)
  escapeAdjacentTextBrackets(nodes, source, edits)
  return { output: applyEdits(source, selectEdits(edits)), records }
}

/** Both registered default hosts render the old and new source alike. */
export function sameExtensionHosts(old: string, next: string, registered: readonly RegisteredExtension[]): boolean {
  const oldHosts = registered.map(name => name === 'wikilinks' ? oldWikilinks() : oldSemanticSpan())
  const newHosts = registered.map(name => name === 'wikilinks' ? wikilinks() : semanticSpan())
  try {
    return compareHtmlExact(carveToHtml(old, { extensions: oldHosts }),
      render(next, withExtensions(...newHosts))).equal
  } catch { return false }
}
