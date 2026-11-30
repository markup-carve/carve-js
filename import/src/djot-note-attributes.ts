// Djot attributes on a footnote definition: djot.js keeps them on the footnote node but writes no HTML for them, so
// the HTML bridge never sees them. Each attribute block is reported at its source, as 0.1 did (carve-js#5833).
import { parse as parseDjot, type Pos } from '@djot/djot'
import { finding, type Context, type ImportDiagnostic } from './kit.ts'

interface DjotFootnote { attributes?: Record<string, string>, pos?: Pos }

function footnotesOf(doc: object): DjotFootnote[] {
  const footnotes: unknown = Reflect.get(doc, 'footnotes')
  return footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes as Record<string, DjotFootnote>) : []
}

function hasAttributes(note: DjotFootnote): boolean {
  return note.attributes !== undefined && Object.keys(note.attributes).length > 0
}

/**
 * The start of the block run the footnote opens: just after the last blank line before `end`, and not before `floor`,
 * the previous attributed definition, whose own blocks it cannot share. The floor keeps the scans disjoint.
 */
function runStart(input: string, end: number, floor: number): number {
  for (let at = input.lastIndexOf('\n', end - 1); at > floor; at = input.lastIndexOf('\n', at - 1)) {
    const previous = input.lastIndexOf('\n', at - 1)
    if (/^[ \t>]*$/u.test(input.slice(previous + 1, at))) return at + 1
  }
  return floor
}

/** A block of Djot comments sets no attribute, so nothing of it is lost. */
function commentOnly(inner: string): boolean {
  return /^(?:[\s>]|%[^%]*%)*$/u.test(inner)
}

/** The `{...}` attribute blocks between `start` and `end`, a quoted value kept whole. */
function attributeBlocks(input: string, start: number, end: number): [number, number][] {
  const blocks: [number, number][] = []
  let depth = 0
  let open = -1
  let quoted = false
  for (let at = start; at < end; at++) {
    const ch = input[at]
    if (quoted) {
      if (ch === '\\') at++
      else if (ch === '"') quoted = false
    } else if (ch === '"' && depth > 0) quoted = true
    else if (ch === '{' && depth++ === 0) open = at
    else if (ch === '}' && depth > 0 && --depth === 0) blocks.push([open, at + 1])
  }
  return blocks
}

/** The blocks that stand right before `end`, with only line prefixes between them: an earlier definition ends the run. */
function adjacentBlocks(input: string, blocks: [number, number][], end: number): [number, number][] {
  let first = blocks.length
  let next = end
  while (first > 0 && /^[\s>]*$/u.test(input.slice(blocks[first - 1]![1], next))) next = blocks[--first]![0]
  return blocks.slice(first)
}

/**
 * One `import-attribute-dropped` finding for each attribute block of a footnote definition, at the block's range in the
 * Djot source. `positioned` says whether `doc` was parsed with source positions; without them the input is parsed
 * again, which happens only when a footnote has attributes.
 */
export function djotNoteAttributeLosses(input: string, doc: object, positioned: boolean): ImportDiagnostic[] {
  if (!footnotesOf(doc).some(hasAttributes)) return []
  const notes = positioned ? footnotesOf(doc) : footnotesOf(parseDjot(input, { sourcePositions: true }))
  const context: Context = { format: 'djot', input, diagnostics: [] }
  const starts = notes.filter(hasAttributes).map((note) => note.pos?.start.offset).filter((at) => at !== undefined)
  let floor = 0
  for (const end of starts.sort((a, b) => a - b)) {
    const blocks = adjacentBlocks(input, attributeBlocks(input, runStart(input, end, floor), end), end)
    floor = end
    for (const [from, to] of blocks) {
      if (commentOnly(input.slice(from + 1, to - 1))) continue
      finding(context, 'import-attribute-dropped', 'footnote', 'Attributes of a footnote definition dropped', from, to)
    }
  }
  return context.diagnostics
}
