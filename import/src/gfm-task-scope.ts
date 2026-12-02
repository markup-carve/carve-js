import type { CompileContext, HtmlExtension, Token } from 'micromark-util-types'

const STATES = new Set([' ', 'x', 'X'])

/**
 * A box is read on any list item, in any container, as the GFM text defines a task list item (carve-js#6112), but only
 * with a literal space, `x` or `X` in the pair and a space or tab after it on that line (carve-php#2366); micromark
 * also reads a tab or line ending in the pair. `source` is the text micromark parsed, so token offsets index it.
 */
export function scopedGfmTasks(source: string): HtmlExtension {
  let text = false
  return {
    enter: {
      taskListCheck(this: CompileContext, token: Token) {
        const after = source[token.end.offset]
        text = !STATES.has(source[token.start.offset + 1] ?? '') || (after !== ' ' && after !== '\t')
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
