// C2-I-077 (carve#8527): the finding stands where the parse of the content with the comment as text has a label that
// holds the comment.
import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { lint } from '../src/index.ts'
import { perfIt, timeCalls } from './helpers/scaling.ts'

const offsets = (source: string): (number | undefined)[] =>
  lint(source).filter((entry) => entry.code === 'comment-in-reference-label').map((entry) => entry.range?.startOffset)

describe('comment-in-reference-label reads the comment as the parser would', () => {
  it.each<[string, number[]]>([
    // C2-I-089: the note would close only because a caret pair in it opens, so the caret pairs are ordinary.
    ['^[a [^n [x][q][k\nz %% b]]', []],
    ['^[a [^x ^[a [x]][k %% b]', [18]],
    ['^[a ^[inner][a %% b][a[b]]', [14]],
    // A closed note takes no label, and the note behind it holds the full reference.
    ['^[n][a ^[see [^x][label %% b]]]', [23]],
    ['^[n][a ^[see [^x][label %% b]]](url)', [23]],
    // A construct runs past the line that the atom ends on.
    ['^[note [^a %% b] {% ]\n%} [x][a\n[b]]', []],
    ['^[note [^a %% b] {% ]\nc %} [x\ny](link) ]', []],
    // C2-B-138: outside a quote `> %%` starts no comment-only line; in one it does.
    ['^[see [^a %% b] {% ]\n> %% remark\n> c %}', [9]],
    ['> ^[see [^a %% b] {% ]\n> %% remark\n> c %}', []],
    ['^[note [^a %% b] {% ]\nx %} {% [\n>%% text\nx %} ]', []],
    // Links behind an extension and behind a label.
    ['^[note :s[[^a %% b]][x](a]b)', [13]],
    ['^[note [^a %% b][[x][y](a]b)', [10]],
    // `%%}` in the comment closes the braced comment.
    ['^[note [^a %% b] {% 100%%} ]\nx %}', []],
    // C2-I-074: the text of the comment closes an image, whose alt holds no label.
    ['![k [^a %% b] c](u)', []],
    ['![k\n[^a %% b] c](u)', []],
    // C2-B-138: as text the comment no longer ends the braced comment that opens before it.
    ['a {% [^x\n%% b]\nc %}', []],
    // C2-I-072: a definition makes the first pair an image, whose alt holds its `%%` as source.
    ['![a %% b] [x][k %% c]\n\n[a %% b]: /url', [15]],
    // A shortcut has no label of its own.
    ['^[n] [x %% b]\n\n[x \\%% b]: /url', []],
    // The content of a leaf extension, a snippet and a title starts behind the marker.
    ['::foo[^[see [^x][label %% b]]]', [22]],
    ['{$x title=" %% "}: [x][a %% b]', [24]],
    ['::: note "^[see [^x][label %% b]]"\nhi\n:::', [26]],
    ['::: panel "^[see [^x][label %% b]]"\nhi\n:::', [27]],
    // The lines of nested containers are read without their prefixes.
    ['- > ^[a [^x ^[a\n  > [x]][k %% b]', [26]],
    // C2-I-074: the comment read as text completes an image, whose alt takes the comment before it as source.
    ['![x %% ][\n> %% b]', [11]],
    ['> ![x %% ][\n> > %% b]', [15]],
    ['![x %% ] [\n> %% b]', []],
    ['![(u)[^a %% b] > %% b][a[b]]', []],
    ['| a | ![[^a %% b]{# ][a[b]][x]][k [x][q] |', []],
    ['{% [x][k\n%% b]\n%} ^[hi]', []],
    ['^[a [^k %% b][a[b]] ![x %% ]\n\n[x %%]: u "%%"', []],
    // C2-B-234: as text a line that is not indented past the marker ends the caption or the heading.
    ['| a |\n^ ![x %% ][\n%% b]', []],
    ['> | a |\n>  ^ [x][k\n>  %% b]', []],
    ['> | a |\n>  ^ [x][k\n>   %% b]', [23]],
    ['- == [x][k\n  %% b]', []],
    ['- == [x][k\n   %% b]', [14]],
    ['| a |\n^ [x][k\n  > %% b]', [17]],
    ['> == ![x %% ][\n%% b]', []],
    ['   {#id}\n== [x][k\n %% b]', [19]],
    [' \t== [x][k\n     %% b]', [16]],
    ['## [x][k\n  %% b]', [11]],
    ['- > == [x][k\n  >  %% b]', [18]],
    ['- > == [x][k\n  > %% b]', []],
    ['[^a>b]: == [x][k\n         %% b]', [26]],
    ['> \t== [x][k\n  > \t%% b]', [17]],
    [':: [x][k\n%% b]\n: d', []],
    ['a. == ![x %% ][\n %% b]', []],
    ['> a\n+\n== ![x %% ][\n> %% b]', []],
    ['> a\n+\n- > == ![x %% ][\n>  %% b]', []],
    ['- [x] +         \n== ![x %% ][\n %% b]', []],
    ['. == ![x %% ][\n   %% b]', [18]],
    ['== ![x\n%% alt](url) [x][k %% b]', [25]],
    ['- [x] +\n== ![x %% ][\n %% b]', []],
    ['== ^[a [^k\n\t> %% b][a[b]]', []],
    ['[^ab\tc]: == ![x %% ][\n          %% b]', []],
    ['> == ^[a [^k\n>  > %% b][a[b]]', []],
    ['- [>] == [x][k\n       %% b]', [22]],
    ['- a\n+\n| a |\n\t^ [x][k\n   %% b]', [24]],
  ])('%j', (source, expected) => {
    expect(offsets(source)).toEqual(expected)
  })

  it('reads a note behind many commented labels the same way', () => {
    const labels = '[x][k %% b]\n'.repeat(40)
    expect(offsets(`${labels}^[see [^x][label %% b]]`)).toHaveLength(41)
    expect(offsets(`${labels}^[note [^foo %% b]]`)).toHaveLength(40)
    expect(offsets(`^[a\n${labels}`)).toHaveLength(40)
  })

  it('reads more comments than a content may read whole', () => {
    expect(offsets('^[see [^x][label %% b]]\n'.repeat(200))).toHaveLength(200)
    expect(offsets('^[note [^foo %% b]]\n'.repeat(200))).toEqual([])
  })

  it('keeps the other findings where a content holds more images than it may read again', () => {
    const image = '![x %% ][\n> %% b]\n'
    const notes = '^[note [^foo %% b]]\n'.repeat(60)
    expect(offsets(`\\${image}`.repeat(200))).toEqual([])
    expect(offsets(`${notes}\\${image}`)).toEqual([])
    expect(offsets(`${notes}${image}`)).toEqual([1211])
    expect(offsets(`== x\n${'%% ][\n %% ]\n'.repeat(8)} ^[note [^foo %% b]\n ${'a'.repeat(4100)}]`)).toEqual([])
    expect(offsets(`== ${'a'.repeat(4100)}\n${' ![x %% ][\n\t%% b]\n'.repeat(8)} ![x %% ][\n %% b]`))
      .toEqual([4116, 4134, 4152, 4170, 4188, 4206, 4224, 4242])
    expect(offsets(`${image.repeat(40)}![x %% ][\n> [a %% b]\n`)).toContain(734)
  })

  it('reads the comments of a paragraph of 90,000 characters', () => {
    expect(offsets(`${'a'.repeat(90000)}\n${'^[note [^foo %% b]]\n'.repeat(3)}`)).toEqual([])
  })

  it('reads a block the same way in an incremental lint, whatever the blocks before it hold', () => {
    const rest = 'one\n\ntwo\n\n^[see [^x][label %% b]]\n'
    const session = createIncrementalLintSession()
    session.analyze(`a\n\nb\n\n${rest}`)
    const source = `a\n\n^[x]\n${'[x][k %% b]\n'.repeat(169)}\n${rest}`
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('reads a label that opens far before its comment behind many others', () => {
    const long = `[x][k\n%% b] ${'a'.repeat(140)} {%\n${'b'.repeat(130)} [x][k\n%% b] %}\n`
    expect(offsets(long.repeat(24))).toHaveLength(48)
    expect(offsets(`[${'a'.repeat(140)}][k\n%% b]\n`.repeat(200))).toHaveLength(200)
    expect(offsets(`^[a\n${`[x][${'a'.repeat(500)}\n%% b]\n`.repeat(12)}`)).toHaveLength(12)
  })

  it('finds the same in an incremental lint when only the indent of a heading changes', () => {
    const session = createIncrementalLintSession()
    session.analyze('foo\n\n == [x][k\n %% b]')
    const source = 'foo\n \n== [x][k\n %% b]'
    expect(offsets(source)).toEqual([16])
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('finds the same in an incremental lint when only a definition changes', () => {
    const source = (key: string): string =>
      `^[note [^foo %% b] ![x\ny %% z] [[\n]]\n\none\n\ntwo\n\nthree\n\n[${key}]: /url\n`
    const session = createIncrementalLintSession()
    session.analyze(source('abc'))
    expect(session.analyze(source('x y %% z')).diagnostics).toEqual(lint(source('x y %% z')))
  })

  perfIt('looks for the opener of a label behind the last comment only', () => {
    const source = (count: number): string => `^[x]\n${'a %% b]\n'.repeat(count)}`
    offsets(source(4000))
    const small = timeCalls(() => { offsets(source(8000)) }, 200).msPerCall
    expect(timeCalls(() => { offsets(source(64000)) }, 200).msPerCall / small).toBeLessThan(24)
  })
})
