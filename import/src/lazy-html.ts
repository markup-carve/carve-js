import { htmlFlow } from 'micromark-core-commonmark'
import type { Construct, Extension, State } from 'micromark-util-types'

/**
 * CommonMark 0.31 §4.6: a line with only a complete tag (start condition 7) cannot interrupt a paragraph. On a lazy
 * line micromark lets it, which puts the tag in the container and the lines after it outside.
 */
const lazyHtmlFlow: Construct = { ...htmlFlow, name: 'lazyHtmlFlow', tokenize(effects, ok, nok) {
  const { lazy } = this.parser
  const { line } = this.now()
  if (!this.interrupt || !lazy[line]) return htmlFlow.tokenize.call(this, effects, ok, nok)
  const restored = (next: State): State => code => {
    lazy[line] = true
    return next(code)
  }
  lazy[line] = false
  return htmlFlow.tokenize.call(this, effects, restored(ok), restored(nok))
} }

export function lazyHtml(): Extension {
  return { flow: { 60: lazyHtmlFlow }, disable: { null: ['htmlFlow'] } }
}
