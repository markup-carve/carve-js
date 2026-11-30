// carve-js#5833: djot.js keeps the attributes of a footnote definition in its tree but renders none of them, and a
// Carve footnote definition has no attributes either, so the import reports each such loss at its Djot source line, as
// the 0.1 importer did with `djot-footnote-definition-attributes-dropped`.
import { parse as parseDjot } from '@djot/djot'
import type { Pos } from '@djot/djot'
import { utf8Length } from '../../src/positions.ts'
import type { ImportDiagnostic } from './kit.ts'

const MESSAGE = 'Carve cannot represent attributes on a footnote definition; they were dropped.'

function attributedNotes(root: object): object[] {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  if (footnotes === null || typeof footnotes !== 'object') return []
  return Object.values(footnotes as Record<string, unknown>).filter((note): note is object => {
    const attributes: unknown = note !== null && typeof note === 'object' ? Reflect.get(note, 'attributes') : undefined
    return attributes !== null && typeof attributes === 'object' && Object.keys(attributes).length > 0
  })
}

/** True when any footnote definition of the parsed tree carries attributes. */
export function hasNoteAttributes(root: object): boolean {
  return attributedNotes(root).length > 0
}

// The text of a line once its block quote markers and spaces are gone.
function content(line: string): string {
  return line.replace(/^[ \t>]*/u, '').trimEnd()
}

interface Block { open: number, close: number, comment: boolean }

// A block of Djot comments only sets no attribute, so nothing of it is lost (0.1). A comment may end at the brace.
const COMMENT_BLOCK = /^\{(?:\s|%[^%]*%)*(?:%[^%}]*)?\}$/u

/** The closing brace of the attribute block opening at `open`; undefined at a nested brace, -1 past the text's end. */
function blockEnd(text: string, open: number): number | undefined {
  let quoted = false
  let comment = false
  for (let at = open + 1; at < text.length; at++) {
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
    if (!block.comment) found.unshift(top + line)
    end = block.open - 2
  }
  return found
}

/**
 * One `import-attribute-dropped` entry per attribute block of a footnote definition, at the block's opening line.
 * `positioned` is the parsed tree when it has source positions; otherwise the input is parsed again with them.
 */
export function djotNoteAttributeLosses(input: string, positioned?: object): ImportDiagnostic[] {
  const root = positioned ?? parseDjot(input, { sourcePositions: true }) as object
  const starts = attributedNotes(root).map((note) => (Reflect.get(note, 'pos') as Pos).start.line).sort((a, b) => a - b)
  const lines = input.split(/\r\n|\r|\n/u)
  const lineStarts: number[] = [0]
  for (const match of input.matchAll(/\r\n|\r|\n/gu)) lineStarts.push(match.index + match[0].length)
  // The lines ascend, so the UTF-8 offsets advance from the previous one and the scan stays linear.
  let char = 0
  let byte = 0
  const bytes = (at: number): number => {
    byte += utf8Length(input.slice(char, at))
    char = at
    return byte
  }
  const found = starts.flatMap((definitionLine, index) => attributeLines(lines, definitionLine, starts[index - 1] ?? 0))
  return found.map((sourceLine) => {
    const text = lines[sourceLine - 1]!
    const lead = text.length - text.replace(/^[ \t>]*/u, '').length
    const startOffset = bytes(lineStarts[sourceLine - 1]! + lead)
    const endOffset = bytes(lineStarts[sourceLine - 1]! + text.length)
    return { code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss', message: MESSAGE,
      foreignType: 'footnote', sourceLine, fidelity: 'dropped', confidence: 'exact', range: { startOffset, endOffset } }
  })
}
