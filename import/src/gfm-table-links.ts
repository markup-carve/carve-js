import type { Event, Token } from 'micromark-util-types'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { applyEdits, gfmTableRows, isEscaped, type Edit } from './gfm-table-labels.ts'

export interface TableLinks {
  input: string
  originalOffset: (at: number) => number
  /** The rows whose references resolve only in the changed input. */
  rows: [number, number][]
}

interface Definition { token: Token, raw: string }
interface Reference { start: number, end: number, label: string, inline: boolean, collapsed?: Token, full?: Definition }
interface Scan { definitions: Definition[], references: Reference[], opaque: [number, number][] }

/** References that render as a pipe; the first one the input does not hold is free. */
const PIPES = ['&#124;', '&#x7c;', '&#0124;', '&#x07c;', '&#00124;', '&#x007c;', '&#000124;', '&#0000124;']
const LABEL = /\[((?:\\.|[^\\[\]]){1,999})\]/gu
/** Text that decodes no character reference. */
const VERBATIM = /[`$<@]|:\/\/|www\./iu
const OPAQUE = new Set(['codeText', 'htmlText', 'resource', 'autolink', 'literalAutolink', 'codeFenced', 'codeIndented', 'htmlFlow'])

/** The spelling of the pipes in a label. */
type Pipe = (raw: string) => string

function freePipe(input: string): Pipe {
  const folded = input.includes('&#') ? input.toLowerCase() : ''
  const free = PIPES.find(text => !folded.includes(text)) ?? PIPES[0]!
  return raw => (VERBATIM.test(raw) ? '\\|' : free)
}

function pipeEdits(source: string, start: number, end: number, text: string): Edit[] {
  const edits: Edit[] = []
  for (let at = source.indexOf('|', start); at >= 0 && at < end; at = source.indexOf('|', at + 1)) {
    if (!isEscaped(source, at)) edits.push({ start: at, end: at + 1, text })
  }
  return edits
}

/** A label outside tables, spelled as the cells spell it. */
function spelled(raw: string, pipe: Pipe): string {
  return pipeEdits(raw, 0, raw.length, pipe(raw)).reduceRight((text, edit) =>
    text.slice(0, edit.start) + edit.text + text.slice(edit.end), raw).replace(/\s+/gu, ' ')
}

/** The decoded label of a cell: the cell consumes one backslash before each pipe. */
function cellKey(raw: string): string { return normalizeIdentifier(raw.replace(/\\\|/gu, '|')) }

function scanReference(open: Reference | undefined, kind: Event[0], token: Token, context: Event[2]): void {
  if (open === undefined) return
  if (kind === 'enter') {
    if (token.type === 'reference') open.collapsed = token
    else if (token.type === 'resource') open.inline = true
  } else if (token.type === 'labelText') open.label = context.sliceSerialize(token)
  else if (token.type === 'referenceString') open.full = { token, raw: context.sliceSerialize(token) }
}

function scanEvents(events: readonly Event[]): Scan {
  const scan: Scan = { definitions: [], references: [], opaque: [] }
  const open: Reference[] = []
  for (const [kind, token, context] of events) {
    if (token.type === 'link' || token.type === 'image') {
      if (kind === 'enter') open.push({ start: token.start.offset, end: token.end.offset, label: '', inline: false })
      else scan.references.push(open.pop()!)
      continue
    }
    scanReference(open.at(-1), kind, token, context)
    if (kind === 'enter') continue
    if (token.type === 'definitionLabelString') scan.definitions.push({ token, raw: context.sliceSerialize(token) })
    else if (OPAQUE.has(token.type)) scan.opaque.push([token.start.offset, token.end.offset])
  }
  return scan
}

/** Whether each position, asked in ascending order, stands in one of the ranges. */
export function within(ranges: readonly [number, number][]): (at: number) => boolean {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  let next = 0
  let end = 0
  return at => {
    for (; next < sorted.length && sorted[next]![0] <= at; next++) end = Math.max(end, sorted[next]![1])
    return at < end
  }
}

interface CellLabel { start: number, end: number, raw: string, key: string }

function cellLabels(input: string, rows: readonly [number, number][]): CellLabel[] {
  return rows.flatMap(([start, end]) => [...input.slice(start, end).matchAll(LABEL)]
    .filter(({ 1: raw = '', index }) => raw.includes('\\|') && !raw.startsWith('^') && !isEscaped(input, start + index))
    .map(({ 1: raw = '', index }) => ({ start: start + index + 1, end: start + index + 1 + raw.length, raw, key: cellKey(raw) })))
}

function cellEdits(input: string, labels: readonly CellLabel[], scan: Scan, defined: ReadonlySet<string>,
  pipe: Pipe): Edit[] {
  const opaque = within(scan.opaque)
  return labels.flatMap(({ start, end, raw, key }) => {
    if (opaque(start) || !defined.has(key) && !defined.has(normalizeIdentifier(raw)) || VERBATIM.test(raw)) return []
    const text = pipe(raw)
    const edits: Edit[] = []
    for (let at = input.indexOf('\\|', start); at >= 0 && at < end; at = input.indexOf('\\|', at + 2)) {
      if (isEscaped(input, at + 1)) edits.push({ start: at, end: at + 2, text })
    }
    return edits
  })
}

/** 0.1 kept a definition-shaped line inside a paragraph as text. */
function definitionShaped(input: string, { start, end }: Reference): boolean {
  return input[end] === ':' && /^[ \t>]*$/u.test(input.slice(input.lastIndexOf('\n', start) + 1, start))
}

function referenceEdit(input: string, reference: Reference, pipe: Pipe): Edit[] {
  if (reference.full !== undefined) {
    const { token, raw } = reference.full
    return pipeEdits(input, token.start.offset, token.end.offset, pipe(raw))
  }
  if (definitionShaped(input, reference)) return []
  const key = spelled(reference.label, pipe)
  if (reference.collapsed === undefined) return [{ start: reference.end, end: reference.end, text: `[${key}]` }]
  const at = reference.collapsed.start.offset + 1
  return [{ start: at, end: at, text: key }]
}

/**
 * Micromark matches a cell label before the cell decodes `\|`, so a label with a pipe gets one spelling in the cells,
 * the definition and the references outside tables.
 */
export function gfmTableLinks(input: string, codeLines: ReadonlySet<number>, parse: () => readonly Event[]): TableLinks {
  const unchanged: TableLinks = { input, originalOffset: at => at, rows: [] }
  const rows = gfmTableRows(input, codeLines)
  const labels = cellLabels(input, rows)
  if (labels.length === 0) return unchanged
  const scan = scanEvents(parse())
  const pipe = freePipe(input)
  const keys = new Set(labels.map(({ key }) => key))
  const used = scan.definitions.filter(({ token, raw }) => keys.has(normalizeIdentifier(raw))
    && pipeEdits(input, token.start.offset, token.end.offset, '').length > 0)
  const defined = new Set(scan.definitions.map(({ raw }) => normalizeIdentifier(raw)))
  const moved = new Set(used.map(({ raw }) => normalizeIdentifier(raw)))
  const inRow = within(rows)
  const outside = scan.references.sort((a, b) => a.end - b.end).filter(({ end, inline, full, label }) =>
    !inRow(end - 1) && !inline && moved.has(normalizeIdentifier(full?.raw ?? label)))
  const edits = [...cellEdits(input, labels, scan, defined, pipe),
    ...used.flatMap(({ token, raw }) => pipeEdits(input, token.start.offset, token.end.offset, pipe(raw))),
    ...outside.flatMap(reference => referenceEdit(input, reference, pipe))]
  return edits.length === 0 ? unchanged : { ...applyEdits(input, edits), rows }
}
