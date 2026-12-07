// GFM footnote definitions inside other containers, where micromark's own parse or HTML loses a block boundary.
import type { CompileContext, Event, Extension, HtmlExtension, State, Token } from 'micromark-util-types'
import { gfmFootnote, gfmFootnoteHtml } from 'micromark-extension-gfm-footnote'

/** Marks the `<p>` of `noteBoundaryHtml`, which does not make its list loose. */
export const TIGHT_PARAGRAPH = 'data-carve-import-tight'

/**
 * A nested note continues on lines indented four columns past its own start (carve-js#6151). With no indent left to
 * read, micromark-extension-gfm-footnote 2.1.0 takes the one its outer note consumed.
 */
export function gfmNotes(): Extension {
  const syntax = gfmFootnote()
  const entry = syntax.document?.[91]
  const note = Array.isArray(entry) ? entry[0] : entry
  const continuation = note?.continuation
  if (note === undefined || continuation === undefined) return syntax
  return { ...syntax, document: { 91: { ...note, continuation: { ...continuation, tokenize(effects, ok, nok) {
    const before = this.events.length
    const indented: State = code => this.events.length === before && code !== null && code >= 0 && code !== 32 ? nok(code) : ok(code)
    return continuation.tokenize.call(this, effects, indented, nok)
  } } } } }
}

interface NoteBoundaries {
  /** The paragraphs of a list item that follow a paragraph and a note. */
  separated: Set<Token>
  /** The notes that end after their line ending, where the next container of the same parent opens. */
  late: Set<Token>
  /** A removed note ended on a blank line, so its following item paragraph makes the list loose. */
  loose: Set<Token>
}

const LINE_ENDINGS = new Set(['lineEnding', 'lineEndingBlank'])

interface Scan extends NoteBoundaries {
  /** Open containers, innermost last, and what the current list item or container holds so far. */
  open: { paragraph: boolean, note: boolean, loose: boolean }[]
  ended: Token | undefined
  source: string
}

function enterBlock(scan: Scan, token: Token): void {
  if (scan.ended !== undefined && !LINE_ENDINGS.has(token.type)) scan.late.add(scan.ended)
  scan.ended = undefined
  const block = scan.open.at(-1)!
  if (token._container === true) scan.open.push({ paragraph: false, note: false, loose: false })
  else if (token.type === 'listItemPrefix') block.paragraph = block.note = block.loose = false
  else if (token.type === 'paragraph') {
    if (block.note) scan.separated.add(token)
    if (block.note && block.loose) scan.loose.add(token)
    block.paragraph = true
    block.loose = false
  }
}

function exitBlock(scan: Scan, token: Token): void {
  if (token._container !== true) return
  scan.open.pop()
  if (token.type !== 'gfmFootnoteDefinition') return
  scan.ended = token
  const outer = scan.open.at(-1)!
  outer.note = outer.paragraph
  const cr = scan.source.indexOf('\r', token.end.offset)
  const lf = scan.source.indexOf('\n', token.end.offset)
  const end = cr < 0 ? lf : lf < 0 ? cr : Math.min(cr, lf)
  const lineEnd = end < 0 ? scan.source.length : end
  const lines = scan.source.slice(token.start.offset, lineEnd).split(/\r\n|\r|\n/u)
  const blank = (line: string | undefined): boolean => line !== undefined && /^[ \t>]*$/u.test(line)
  const rest = scan.source.slice(token.end.offset, lineEnd)
  outer.loose ||= blank(lines.at(-1)) && rest.trim() === ''
    || blank(lines.at(-2)) && rest.trim() !== ''
}

function noteBoundaries(events: readonly Event[], source: string): NoteBoundaries {
  const scan: Scan = { separated: new Set(), late: new Set(), loose: new Set(),
    open: [{ paragraph: false, note: false, loose: false }], ended: undefined, source }
  for (const [kind, token] of events) (kind === 'enter' ? enterBlock : exitBlock)(scan, token)
  return scan
}

/**
 * A note renders elsewhere, so micromark's HTML joins what stands around it: the paragraphs of a tight item, which have
 * no tags (carve#7486), and, after a late end, the first two lines of the next block, whose line ending it drops.
 */
export function noteBoundaryHtml(events: readonly Event[], source: string): HtmlExtension {
  const { separated, late, loose } = noteBoundaries(events, source)
  const endNote = gfmFootnoteHtml().exit?.['gfmFootnoteDefinition']
  const tight = (context: CompileContext): boolean => context.getData('tightStack')?.at(-1) === true
  return {
    enter: separated.size === 0 ? {} : { paragraph(token) {
      if (!tight(this) || separated.has(token)) {
        this.lineEndingIfNeeded()
        this.tag(tight(this) && !loose.has(token) ? `<p ${TIGHT_PARAGRAPH}="">` : '<p>')
      }
      this.setData('slurpAllLineEndings')
    } },
    exit: {
      gfmFootnoteDefinition(token) {
        endNote?.call(this, token)
        // micromark drops one line ending here; a later one, if this one is already dropped or behind.
        if (late.has(token) || this.getData('slurpAllLineEndings') === true) this.setData('slurpOneLineEnding')
      },
      ...separated.size === 0 ? {} : { paragraph(this: CompileContext, token: Token) {
        if (tight(this) && !separated.has(token)) this.setData('slurpAllLineEndings', true)
        else this.tag('</p>')
      } },
    },
  }
}
