// C2-I-089, C2-I-074 with C2-I-118: how a note or an image reads does not depend on how many notes or openers that never
// close stand in front of it (carve#8599, carve#8652).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readsPerCharacter } from './support/reads.ts'

const PAIR = '^[![^[[^][^] %%]\n![[^] %%](u)\n'
const COMMENTS = 'x ![ %% ]\ny ]\n'

/** The paragraph of `line`, `count` times. */
function repeated(line: string, count: number): string {
  return `<p>${Array.from({ length: count }, () => line).join('\n')}</p>`
}

describe('notes behind any number of notes that never close', () => {
  it.each([1, 99, 100, 800, 3200])('reads %i pairs of lines as each reads alone', (count) => {
    const alone = '^[<img src="u" alt="^[[^][^] %%]\n![[^] %%">'
    expect(render(PAIR.repeat(count))).toBe(repeated(alone, count))
    expect(render(PAIR.repeat(count).replaceAll('%%', 'aa'))).toBe(repeated(alone.replaceAll('%%', 'aa'), count))
  })

  // The code span of the first note hides the `^[` of the second, but not that of the third.
  it('settles notes that an atom hides from the note in front', () => {
    const line = ':n[^[[^a`]\n'
    const html = render(line.repeat(99))
    expect(html).toBe(repeated(':n[^[[^a`]', 99))
  })

  // One entry is left for the last note, so the `[` in it is text and the `]` closes the note.
  it('closes the note that has no room for the bracket in it', () => {
    const html = render(':n[^[[^a`]\n'.repeat(100))
    expect(html.match(/role="doc-noteref"/g)).toHaveLength(1)
    expect(html).toContain(':n[<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a></p>')
    expect(html).toContain('<p>[^a`<a')
  })

  // In the note in front, the code span hides the extension, so the shared `]` takes a link tail there.
  it('does not take the reading of another note over where a bracket closes something else', () => {
    expect(render('x ^[[^`] ^[:n[`](])\n')).toContain('x ^[[^`] <a id="fnref1"')
  })

  it('counts the delimiters that found no room in a note in front', () => {
    expect(render(`x ${'['.repeat(197)} ^[[^[] ^[*a[x]\n`)).toContain('<p>*a[x<a')
  })

  it.each([PAIR, `x ![\n${PAIR}`, ':n[^[[^a`]\n', '*}[^c]^[\n a \n', '^[[^`]] a `x\n'])('reads %j a bounded number of times', (line) => {
    const [small, large] = [readsPerCharacter(line.repeat(500)), readsPerCharacter(line.repeat(8000))]
    expect(large).toBeLessThan(Math.max(4, small * 1.1))
  })
})

describe('images behind an opener that never closes', () => {
  it.each([0, 6, 36, 37, 300, 3000])('reads an image over two lines behind %i pairs of comment lines', (count) => {
    const tail = 'x ![a %% [\ny %% ](u)'
    expect(render(`x ![\n${COMMENTS.repeat(count)}${tail}\n`))
      .toBe(`<p>x ![\n${'x ![\ny ]\n'.repeat(count)}x <img src="u" alt="a %% [\ny %% "></p>`)
  })

  it('lets the open image take what stands behind the comments', () => {
    const source = `x ![\n${COMMENTS.repeat(300)}*a* {*b*} ](u) c\n`
    expect(render(source)).toBe(`<p>x <img src="u" alt="\n${COMMENTS.repeat(300)}*a* {*b*} "> c</p>`)
  })

  it('keeps the percent sign in the label of an image that an open one may cover', () => {
    expect(render(`${COMMENTS.repeat(40)}x ![ ![a][k %% ] b ](u)\n`))
      .toBe(`<p>${'x ![\ny ]\n'.repeat(40)}x <img src="u" alt=" ![a][k %% ] b "></p>`)
  })

  it('reads the comment lines a bounded number of times', () => {
    expect(readsPerCharacter(`x ![\n${COMMENTS.repeat(8000)}`)).toBeLessThan(20)
  })
})
