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
import { lineOf, readLines } from './source.ts'
import { semanticNameFormEnd } from '../../src/semantic-name-form.ts'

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
function semanticRespelling(node: Node01, original: string,
  registered: readonly RegisteredExtension[]): { id: string, text: string, end: number } | undefined {
  if (!registered.includes('samp') || node.type !== 'inline_extension' || typeof node.name !== 'string') return undefined
  const content = (node as Node01 & { content?: Node01[] }).content
  const bodyEnd = (content?.at(-1)?.pos?.endOffset ?? node.pos!.startOffset + node.name.length + 2)
    - node.pos!.startOffset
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

function bareCaretBefore(source: string, start: number): boolean {
  if (source[start - 1] !== '^') return false
  let before = start - 2
  while (source[before] === '\\') before--
  return (start - 2 - before) % 2 === 0
}

function coordinateCaretEdits(edits: Edit[]): void {
  const escapedCarets = new Set(edits.filter(edit => edit.text === '\\^').map(edit => edit.start))
  for (const edit of edits) {
    if (edit.text === '[\\' && escapedCarets.has(edit.end)) edit.text = '['
  }
}

export function respellExtensions(source: string, registered: readonly RegisteredExtension[]): {
  output: string, records: ReportRecord[]
} {
  if (registered.length === 0) return { output: source, records: [] }
  const old = registered.flatMap(name => name === 'wikilinks' ? [oldWikilinks()] : [oldSemanticSpan()])
  const nodes: Node01[] = []
  walk(utf16Positions(source, parseOld(source, { positions: true, extensions: old }) as Node01), nodes)
  const edits: Edit[] = []
  const records: ReportRecord[] = []
  const lines = readLines(source)
  for (const node of nodes) {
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
    } else edits.push({ start, end: start + change.end, text: change.text, entry: change.id, sequence: edits.length })
    records.push(recordOf(change.id, lineOf(lines, start), meaning.get(change.id) ?? 'standard extension source respelled'))
  }
  coordinateCaretEdits(edits)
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
