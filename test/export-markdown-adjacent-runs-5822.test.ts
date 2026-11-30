// Port of carve-js 0.1.17 test/adjacent-markdown-runs-merge.test.ts to the 0.2 export (carve-js#5822).
// Two rows keep the 0.2 spelling where carve#7048 writes a strong nested in an emphasis as HTML; both read back.
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const carveToMarkdown = (source: string): string => toMarkdown(parse(source)).output

/**
 * carve-js#1706, the fourth rule in this writer after the padding family
 * (carve-js#1684, carve-js#1688) and flanking (carve-js#1705).
 *
 * Runs of the same character that TOUCH are one run to the reader, of their
 * summed length, and the length decides what that run can do. So the run the
 * writer emitted is not always the run the reader lexes, each half here is
 * individually well-flanked, and no flanking test can see the difference.
 *
 * Read back with markdown-it-py 3.0.0, `commonmark` preset with the
 * `strikethrough` rule ENABLED - the default preset has GFM strikethrough off,
 * which makes every `~~` row read literal for an unrelated reason.
 */
/**
 * The content tilde no longer REACHES the run: carve-js#1710 made M1 escape a
 * literal tilde in text, and an escaped character is not part of a delimiter
 * run. The fence these rows exist for is what matters and it is still not
 * openable, so they stay - only the mechanism under them changed.
 */
describe('a tilde in the content is escaped before it can grow the run', () => {
  it('does not open a code fence at the start of a line', () => {
    expect(carveToMarkdown('{~~x~}\n')).toBe('~~\\~x~~\n')
  })

  it('answers the same way for a tilde at the end of the content', () => {
    expect(carveToMarkdown('{~x~~}\n')).toBe('~~x\\~~~\n')
  })

  it('answers the same way mid-line, where the run is not a fence', () => {
    expect(carveToMarkdown('a {~~x~}b\n')).toBe('a ~~\\~x~~b\n')
  })

  it('takes the decision with no sibling to take it against', () => {
    expect(carveToMarkdown('{~~x~}')).toBe('~~\\~x~~\n')
  })
})

/**
 * The same fence, reached from the other side: two tildes of TEXT and a strike's
 * own two. The text tilde is escaped, so it breaks the run rather than growing
 * it, and the strike beside it keeps its delimiters on both sides.
 */
describe('a tilde in the text is escaped before it can grow the run', () => {
  it('does not open a code fence at the start of a line', () => {
    expect(carveToMarkdown('~~{~x~}\n')).toBe('\\~\\~~~x~~\n')
  })

  it('escapes a single text tilde that reaches a strike', () => {
    expect(carveToMarkdown('a~{~x~}\n')).toBe('a\\~~~x~~\n')
  })

  it('spells the strike with delimiters on the closing side', () => {
    expect(carveToMarkdown('{~x~}~b\n')).toBe('~~x~~\\~b\n')
  })
})

// The ruling on markup-carve/carve#2045: the run on the RIGHT takes the fallback,
// whichever marker the seam is made of.
describe('two runs of the same length cannot both resolve', () => {
  it('re-spells the right of two adjacent emphases', () => {
    expect(carveToMarkdown('a {/x/}{/y/}\n')).toBe('a *x*<em>y</em>\n')
  })

  it('re-spells the right of two adjacent strongs', () => {
    expect(carveToMarkdown('a {*x*}{*y*}\n')).toBe('a **x**<strong>y</strong>\n')
  })

  it('walks a chain of three, leaving the outer two spelled', () => {
    expect(carveToMarkdown('{/x/}{/y/}{/z/}\n')).toBe('*x*<em>y</em>*z*\n')
  })
})

/**
 * The rule of 3 is the whole point of not converting on adjacency: these read
 * back correctly today and have to keep doing so.
 */
describe('a merged run the rule of 3 allows stays a delimiter run', () => {
  it('keeps strong against emphasis, which sums to three', () => {
    expect(carveToMarkdown('a {*x*}{/y/}\n')).toBe('a **x***y*\n')
  })

  it('keeps emphasis against strong, the same sum read the other way', () => {
    expect(carveToMarkdown('a {/x/}{*y*}\n')).toBe('a *x***y**\n')
  })

  it('keeps three against three, where both lengths are multiples of three', () => {
    expect(carveToMarkdown('{/{*x*}/}{/{*y*}/}\n')).toBe('*<strong>x</strong>*<em><strong>y</strong></em>\n')
  })

  it('measures the run a nested delimiter lengthens, not the node\'s own width', () => {
    expect(carveToMarkdown('a {/{*x*}/}{/y/}\n')).toBe('a *<strong>x</strong>*<em>y</em>\n')
  })

  it('re-spells the right-hand strike, whose four tildes the readers split differently', () => {
    expect(carveToMarkdown('a {~x~}{~y~}\n')).toBe('a ~~x~~<del>y</del>\n')
  })

  it('re-spells one strike of a chain of three, which breaks both seams', () => {
    expect(carveToMarkdown('{~x~}{~y~}{~z~}\n')).toBe('~~x~~<del>y</del>~~z~~\n')
  })

  it('leaves a run a space separates from its neighbour alone', () => {
    expect(carveToMarkdown('a {/x/} {/y/}\n')).toBe('a *x* *y*\n')
  })

  it('reads the space the padding moved out of the run as ending it', () => {
    expect(carveToMarkdown('{/x /}{/y/}\n')).toBe('*x* *y*\n')
  })

  it('reads it the same way for a tilde run', () => {
    expect(carveToMarkdown('{~x ~}{~y~}\n')).toBe('~~x~~ ~~y~~\n')
  })

  it('leaves a strike a space separates from a text tilde alone', () => {
    expect(carveToMarkdown('{~x ~}~y\n')).toBe('~~x~~ \\~y\n')
  })

  it('reads the space on the opening side the same way', () => {
    expect(carveToMarkdown('y~{~ x~}\n')).toBe('y\\~ ~~x~~\n')
  })

  it('leaves the inline-HTML kinds alone, which carry no run at all', () => {
    expect(carveToMarkdown('a {-x-}{-y-}\n'))
      .toBe('a <del class="critic-delete">x</del><del class="critic-delete">y</del>\n')
  })
})

/**
 * Two ways the length arithmetic goes wrong if it counts raw characters.
 */
describe('the merged run is weighed against what the reader sees', () => {
  it('does not count an escaped asterisk as part of the run', () => {
    expect(carveToMarkdown('{/x*/}{/~y/}\n')).toBe('*x\\**<em>\\~y</em>\n')
  })

  it('reads the merged run\'s flanking against the sibling\'s content', () => {
    expect(carveToMarkdown('{/x~/}{*y*}\n')).toBe('*x\\~*<strong>y</strong>\n')
  })

  it('re-spells the right-hand side of a tilde seam whatever the content', () => {
    expect(carveToMarkdown('{~x!~}{~y~}\n')).toBe('~~x!~~<del>y</del>\n')
  })
})

/** The marks and text of an HTML paragraph, with edge spaces moved out of the marks the way the export writes them. */
function marks(html: string): string {
  return html.replace(/<(\/?)s>/gu, '<$1del>').replace(/<\/?p>|\n/gu, '')
    .replace(/((?:<(?:em|strong|del)>)+) /gu, ' $1').replace(/ ((?:<\/(?:em|strong|del)>)+)/gu, '$1 ').replace(/ +/gu, ' ').trim()
}

describe('adjacent marks read back as written (carve-js#5822)', () => {
  it('keeps the marks of 500 adjacent-run shapes', () => {
    const kinds = ['/', '*', '~']
    const contents = ['x', 'x!', 'x*', '~y', ' x', 'x ', 'a b', '{/q/}', '{*q*}', '{~q~}']
    const seams = ['', '', ' ', 'a', '!']
    let checked = 0
    for (let at = 0; checked < 500; at++) {
      const pick = (list: readonly string[], salt: number): string =>
        list[(at * 7 + salt * 13 + Math.floor(at / (salt + 3))) % list.length]!
      let source = ''
      for (let run = 0; run < 2 + at % 3; run++) {
        const kind = pick(kinds, run * 3 + 1)
        source += `${run === 0 ? '' : pick(seams, run)}{${kind}${pick(contents, run * 5 + 2)}${kind}}`
      }
      const output = carveToMarkdown(source)
      const read = micromark(output, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] })
      expect(marks(read), `${source} -> ${output}`).toBe(marks(render(source)))
      checked++
    }
  })
})
