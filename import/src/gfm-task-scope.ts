import type { CompileContext, HtmlExtension, Token } from 'micromark-util-types'

const STATES = new Set([' ', 'x', 'X'])

/**
 * cmark-gfm's tasklist extension reads a box only off a line holding one container marker, with a literal space,
 * `x` or `X` in the pair and a space or tab after it on that line (carve-php#2366); micromark reads one off any item.
 * `source` is the text micromark parsed, so token offsets index it.
 */
export function scopedGfmTasks(source: string): HtmlExtension {
  let line = 0
  let markers = 0
  let text = false
  const count = (token: Token): undefined => {
    if (token.start.line !== line) { line = token.start.line; markers = 0 }
    markers++
  }
  return {
    enter: {
      listItemPrefix: count,
      blockQuoteMarker: count,
      taskListCheck(this: CompileContext, token: Token) {
        const after = source[token.end.offset]
        text = token.start.line !== line || markers !== 1 || !STATES.has(source[token.start.offset + 1] ?? '') ||
          (after !== ' ' && after !== '\t')
        if (!text) this.tag('<input data-carve-import-task="" type="checkbox" disabled="" ')
      },
    },
    exit: {
      taskListCheck(this: CompileContext, token: Token) {
        if (text) this.raw(this.encode(this.sliceSerialize(token)))
        else this.tag('/>')
        text = false
      },
      taskListCheckValueChecked(this: CompileContext) { if (!text) this.tag('checked="" ') },
    },
  }
}
