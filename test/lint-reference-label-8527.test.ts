// C2-I-077 (carve#8527): the finding stands where the parse of the content with the comment as text has a label that
// holds the comment.
import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { lint } from '../src/index.ts'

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
    // The content of a leaf extension, a snippet and a title starts behind the marker.
    ['::foo[^[see [^x][label %% b]]]', [22]],
    ['{$x title=" %% "}: [x][a %% b]', [24]],
    ['::: note "^[see [^x][label %% b]]"\nhi\n:::', [26]],
    ['::: panel "^[see [^x][label %% b]]"\nhi\n:::', [27]],
    // The lines of nested containers are read without their prefixes.
    ['- > ^[a [^x ^[a\n  > [x]][k %% b]', [26]],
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

  it('looks for the opener of a label behind the last comment only', () => {
    const time = (count: number): number => {
      const source = `^[x]\n${'a %% b]\n'.repeat(count)}`
      const start = performance.now()
      expect(offsets(source)).toEqual([])
      return performance.now() - start
    }
    time(4000)
    expect(time(64000) / Math.max(time(8000), 1)).toBeLessThan(24)
  })
})
