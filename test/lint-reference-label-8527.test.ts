// C2-I-077 (carve#8527): the finding stands where the parse of the content with the comment as text has a label that
// holds the comment.
import { describe, expect, it } from 'vitest'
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
    // The lines of nested containers are read without their prefixes.
    ['- > ^[a [^x ^[a\n  > [x]][k %% b]', [26]],
  ])('%j', (source, expected) => {
    expect(offsets(source)).toEqual(expected)
  })

  it('reports every comment of a content that holds more of them than it reads as text', () => {
    const lines = Array.from({ length: 200 }, () => '[x][k %% b]')
    expect(offsets(`^[a\n${lines.join('\n')}`)).toEqual(lines.map((line, index) => 4 + index * (line.length + 1) + 5))
  })
})
