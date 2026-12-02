// The spacing of a line-block line (C2-H-043), shared by the HTML renderer and the Markdown export.
import { type Inline } from './ast.ts'

const TAB_STOP = 4

const VERSE_RUN = /[ \t]+/g
const HIGH_SURROGATE = /[\uD800-\uDBFF]/g

/** The first text that can lead a rendered line, past nodes that write no content. */
export function verseLeadTextIndex(nodes: readonly Inline[]): number {
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type === 'comment' || (node.type === 'text' && node.value === '')) continue
    return node.type === 'text' ? at : -1
  }
  return -1
}

/** The columns of `text` with no space or tab in it: one per code point. */
function verseColumns(text: string): number {
  return text.length - (text.match(HIGH_SURROGATE)?.length ?? 0)
}

/**
 * C2-H-043: the text of a line of a line block. Each run of spaces and tabs is written as one `space` per column
 * when it leads the line (`lead`: the node is the line's first child, and the run starts it) or covers two or more
 * columns, and as one space otherwise.
 * Columns count code points from the start of the text node; a tab advances to the next multiple of 4. `write` gets each
 * stretch between runs with its offset in `text`.
 */
export function verseSpacing(text: string, lead: boolean, space: string, write: (text: string, from: number) => string): string {
  const leads = lead && (text[0] === ' ' || text[0] === '\t')
  if (!leads && !text.includes('\t') && !text.includes('  ')) return write(text, 0)
  let out = ''
  let column = 0
  let from = 0
  VERSE_RUN.lastIndex = 0
  for (let match = VERSE_RUN.exec(text); match !== null; match = VERSE_RUN.exec(text)) {
    const word = text.slice(from, match.index)
    out += write(word, from)
    column += verseColumns(word)
    const start = column
    for (const char of match[0]) column = char === '\t' ? column + TAB_STOP - column % TAB_STOP : column + 1
    out += (leads && match.index === 0) || column - start >= 2 ? space.repeat(column - start) : ' '
    from = VERSE_RUN.lastIndex
  }
  return out + write(text.slice(from), from)
}
