// carve-js#5833: djot.js keeps the attributes of a footnote definition in its tree but renders none of them, and a
// Carve footnote definition has no attributes either, so the import reports each such loss at its Djot source line, as
// the 0.1 importer did with `djot-footnote-definition-attributes-dropped`.
import { parseEvents } from '@markup-carve/djot-importer'
import { utf8Length } from '../../src/positions.ts'
import type { ImportDiagnostic } from './kit.ts'

const MESSAGE = 'Carve cannot represent attributes on a footnote definition; they were dropped.'

/** An attached attribute remains on the Djot footnote node; a blank-separated one is detached by the parser patch. */
export function mayHaveNoteAttributeLoss(root: object, input: string): boolean {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  if (footnotes !== null && typeof footnotes === 'object') {
    for (const note of Object.values(footnotes as Record<string, { attributes?: Record<string, string> }>)) {
      if (note.attributes !== undefined && Object.keys(note.attributes).length > 0) return true
    }
  }
  return /\}[ \t]*(?:\r?\n)(?:[ \t>]*\r?\n)+[ \t>]*\[\^[^\]\r\n]+\]:/u.test(input)
}

// The text of a line once its block quote markers and spaces are gone.
function content(line: string): string {
  return line.replace(/^[ \t>]*/u, '').trimEnd()
}

interface Block { open: number, close: number, comment: boolean }

// A block of Djot comments only sets no attribute, so nothing of it is lost (0.1). A comment may end at the brace.
const COMMENT_BLOCK = /^\{(?:\s|%[^%]*%)*(?:%[^%}]*)?\}$/u
// An empty class token does not set an attribute in djot.js, even when grouped with comments.
const EMPTY_ATTRIBUTE_BLOCK = /^\{(?:\s|\.(?=\s|\})|%[^%]*%)*\}$/u

/** The closing brace of the attribute block opening at `open`; undefined at a nested brace, -1 past the text's end. */
function blockEnd(text: string, open: number, limit = text.length): number | undefined {
  let quoted = false
  let comment = false
  for (let at = open + 1; at < limit; at++) {
    const ch = text[at]
    if (quoted) {
      if (ch === '\\') at++
      else if (ch === '"') quoted = false
    } else if (comment) comment = ch !== '%' && ch !== '}'
    else if (ch === '"') quoted = true
    else if (ch === '%') comment = true
    else if (ch === '{') return undefined
    if (ch === '}' && !quoted) return at
  }
  return -1
}

/** The `{...}` blocks of `text` that open a line, in order; a quoted value or a comment may hold braces or newlines. */
function lineBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (let at = 0; at < text.length; at++) {
    if (text[at] !== '{' || (at > 0 && text[at - 1] !== '\n')) continue
    const close = blockEnd(text, at)
    // An unclosed block runs to the end, so no later block can close the run; stopping keeps the scan linear.
    if (close === -1) break
    if (close === undefined) continue
    blocks.push({ open: at, close, comment: COMMENT_BLOCK.test(text.slice(at, close + 1)) })
    at = close
  }
  return blocks
}

/**
 * The opening line of each attribute block right above the definition, top first; each is one loss, as in 0.1. The
 * scan reads the lines from the last blank one, never above `floor`, so the runs of all definitions stay disjoint.
 */
function attributeLines(lines: readonly string[], definitionLine: number, floor: number): number[] {
  let top = definitionLine
  while (top - 1 > floor && content(lines[top - 2]!) !== '') top--
  const run = lines.slice(top - 1, definitionLine - 1).map(content)
  const text = run.join('\n')
  const starts: number[] = [0]
  for (const line of run) starts.push(starts.at(-1)! + line.length + 1)
  const found: number[] = []
  let end = text.length - 1
  let line = run.length - 1
  const blocks = lineBlocks(text)
  for (let index = blocks.length - 1; index >= 0 && blocks[index]!.close === end; index--) {
    const block = blocks[index]!
    while (starts[line]! > block.open) line--
    if (!block.comment && !EMPTY_ATTRIBUTE_BLOCK.test(text.slice(block.open, block.close + 1))) found.unshift(top + line)
    end = block.open - 2
  }
  return found
}

interface AttributeStart { line: number, offset: number }
interface AttributeGroup { start: number, end: number }

/** The source lines of actual attribute blocks in one Djot attribute group. */
function groupBlocks(input: string, group: AttributeGroup, lineAt: (offset: number) => number): AttributeStart[] {
  const found: AttributeStart[] = []
  for (let at = group.start; at < group.end;) {
    if (input[at] !== '{') { at++; continue }
    const close = blockEnd(input, at, group.end)
    if (close === undefined || close === -1) { at++; continue }
    const block = input.slice(at, close + 1)
    if (!COMMENT_BLOCK.test(block) && !EMPTY_ATTRIBUTE_BLOCK.test(block)) found.push({ line: lineAt(at), offset: at })
    at = close + 1
  }
  return found
}

/** Attribute lines detached by the pinned blank-line parser fix, still reported by the 0.1 importer. */
function detachedStarts(definitionLine: number, lines: readonly string[], lineStarts: readonly number[]): AttributeStart[] {
  let blank = definitionLine - 1
  while (blank > 0 && content(lines[blank - 1]!) === '') blank--
  if (blank === definitionLine - 1) return []
  return attributeLines(lines, blank + 1, 0).map(line => ({
    line, offset: lineStarts[line - 1]! + lines[line - 1]!.indexOf('{'),
  }))
}

function footnoteStarts(input: string, groups: readonly AttributeGroup[], offset: number,
  lineAt: (offset: number) => number, lines: readonly string[], lineStarts: readonly number[]): AttributeStart[] {
  if (groups.length === 0) return detachedStarts(lineAt(offset), lines, lineStarts)
  return groups.flatMap(group => groupBlocks(input, group, lineAt))
}

/** djot.js consumes an attribute group at the next block opener, including one inside a list or quote. */
function eventAttributeStarts(input: string, lineAt: (offset: number) => number, lines: readonly string[],
  lineStarts: readonly number[]): AttributeStart[] {
  const found: AttributeStart[] = []
  const groups: AttributeGroup[] = []
  let open = -1
  for (const event of parseEvents(input)) {
    if (event.annot === '+block_attributes') { open = event.startpos; continue }
    if (event.annot === '-block_attributes') {
      if (open >= 0) groups.push({ start: open, end: event.endpos })
      open = -1
      continue
    }
    if (!event.annot.startsWith('+')) continue
    if (event.annot === '+footnote') found.push(...footnoteStarts(input, groups, event.startpos, lineAt, lines, lineStarts))
    groups.length = 0
  }
  return found
}

/**
 * One `import-attribute-dropped` entry per attribute block of a footnote definition, at the block's opening line.
 */
export function djotNoteAttributeLosses(input: string): ImportDiagnostic[] {
  const lines = input.split(/\r\n|\r|\n/u)
  const lineStarts: number[] = [0]
  for (const match of input.matchAll(/\r\n|\r|\n/gu)) lineStarts.push(match.index + match[0].length)
  const lineAt = (offset: number): number => {
    let low = 0
    let high = lineStarts.length
    while (low + 1 < high) {
      const middle = (low + high) >>> 1
      if (lineStarts[middle]! <= offset) low = middle
      else high = middle
    }
    return low + 1
  }
  // The lines ascend, so the UTF-8 offsets advance from the previous one and the scan stays linear.
  let char = 0
  let byte = 0
  const bytes = (at: number): number => {
    byte += utf8Length(input.slice(char, at))
    char = at
    return byte
  }
  // Djot events and the blocks within each group arrive in source order, so UTF-8 offsets can advance once.
  const found = eventAttributeStarts(input, lineAt, lines, lineStarts)
  return found.map(({ line: sourceLine, offset }) => {
    const text = lines[sourceLine - 1]!
    const startOffset = bytes(offset)
    const endOffset = bytes(lineStarts[sourceLine - 1]! + text.length)
    return { code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss', message: MESSAGE,
      foreignType: 'footnote', sourceLine, fidelity: 'dropped', confidence: 'exact', range: { startOffset, endOffset } }
  })
}
