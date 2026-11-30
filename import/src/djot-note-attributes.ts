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

/** The opening line of the attribute block that ends on `last`, or undefined when `last` ends none. */
function attributeOpener(lines: readonly string[], last: number): number | undefined {
  if (!content(lines[last - 1]!).endsWith('}')) return undefined
  for (let line = last; line >= 1; line--) {
    const text = content(lines[line - 1]!)
    if (text === '') return undefined
    if (text.startsWith('{')) return line
  }
  return undefined
}

/** The block attributes stand on the lines right above the definition; the first of them is reported. */
function attributeLine(lines: readonly string[], definitionLine: number): number {
  let line = definitionLine
  for (let opener = line > 1 ? attributeOpener(lines, line - 1) : undefined; opener !== undefined;
    opener = line > 1 ? attributeOpener(lines, line - 1) : undefined) line = opener
  return line
}

/**
 * One `import-attribute-dropped` entry per footnote definition with attributes, at the line of those attributes.
 * `positioned` is the parsed tree when it has source positions; otherwise the input is parsed again with them.
 */
export function djotNoteAttributeLosses(input: string, positioned?: object): ImportDiagnostic[] {
  const root = positioned ?? parseDjot(input, { sourcePositions: true }) as object
  const starts = attributedNotes(root).map((note) => (Reflect.get(note, 'pos') as Pos).start.line).sort((a, b) => a - b)
  const lines = input.split(/\r\n|\r|\n/u)
  const lineStarts: number[] = [0]
  for (const match of input.matchAll(/\r\n|\r|\n/gu)) lineStarts.push(match.index + match[0].length)
  return starts.map((definitionLine) => {
    const sourceLine = attributeLine(lines, definitionLine)
    const text = lines[sourceLine - 1]!
    const lead = text.length - text.replace(/^[ \t>]*/u, '').length
    const start = lineStarts[sourceLine - 1]! + lead
    const end = lineStarts[sourceLine - 1]! + text.length
    return { code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss', message: MESSAGE,
      foreignType: 'footnote', sourceLine, fidelity: 'dropped', confidence: 'exact',
      range: { startOffset: utf8Length(input.slice(0, start)), endOffset: utf8Length(input.slice(0, end)) } }
  })
}
