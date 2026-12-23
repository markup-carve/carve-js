// C2-I-077, C2-I-089 (carve#8504): the finding stands where the brackets form a label once the comment is read as text,
// across the lines of the content (CC-8550 to CC-8556).
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const offsets = (source: string): (number | undefined)[] =>
  lint(source).filter((entry) => entry.code === 'comment-in-reference-label').map((entry) => entry.range?.startOffset)

describe('comment-in-reference-label reads open notes and earlier lines', () => {
  it.each([
    // A note opener that never closes is text, so `[^a` opens a footnote label.
    ['^[see [x][^a %% b]', 12],
    ['x ^[a [^b %% c] y', 9],
    // A braced comment leaves the word before it to decide, also when the second one wraps.
    ['foo{% first %}{% second\nline %}:s[x][label %% b]', 42],
    // C2-I-080: the pair and the label may open on an earlier line.
    ['[x\ny][k %% b]', 7],
    ['[x][k\nfoo %% b]', 9],
    // An atom that opens in the comment text and closes behind it hides the `]` in it, so the note stays open.
    ['^[note\n[^a %% b] {% ]\nc %}', 10],
    ['^[note\n[^a %% b] {% more\n] %}', 10],
    ['^[note\n[^a %% b] `foo\n]`', 10],
    // Separate links behind the comment keep their own brackets.
    ['^[note [^a %% b] [x][y][a](url "see ] here")', 10],
    // An image behind the comment keeps its brackets: its `!` starts no label.
    ['^[note [^a %% b]![cat](a]b)', 10],
    // A second atom behind the first may run on to a later line too.
    ['^[note [^a %% b] {% text\n%} `foo ]\nbar`', 10],
    // C2-I-043: an attribute block is read before an editorial comment. C2-I-078: `[@` starts no label.
    ['^[note [^a %% b] *word*{#id title="]"}', 10],
    ['^[note [^a %% b][@x](url "see ] here")', 10],
    // A line comment behind the atom takes its `]` with it.
    ['^[note [^a %% b] {% hi\n%} a %% ]', 10],
  ])('reports %j', (source, offset) => {
    expect(offsets(source)).toEqual([offset])
  })

  it.each([
    // Inside a note that opened on an earlier line `[^` opens no footnote reference.
    '^[note\n[^foo %% b]\n]]',
    // The note closes only once the comment is read as text.
    '^[note\n[^foo %% b]\n]',
    // The outer opener is text, so `^[inner]` is a note, and a note takes no label.
    '^[see ^[inner][a %% b]',
    // The `]` that ends the caret pair lets the next bracket open a label, and the note closes behind it (C2-I-076).
    '^[note [^a %% b][part [1]]',
    '^[a [^k %% b][a[b]]',
    '^[see [^a %% b][a[b]](u)',
    // C2-B-138: no atom runs past a line that holds only a comment, so the `]` behind the atom opener closes the note.
    '^[note [^a %% b] {% ]\n%% remark\nc %}',
    // The code span behind the comment ends on the next line, so the `]` behind it closes the note.
    '^[note [^a %% b] `a ]\nend` ] `next`',
    // An opener inside a label is text.
    '^[note [^a %% b][a {% hi] ]\n%}',
    // C2-I-063: an editorial comment holds the opener in it. C2-I-050: an opener before a combining mark is text.
    '^[note [^a %% b] {# {%\n#} ] %}',
    '^[note [^a %% b] {%\u0301 ]\n%}',
    // An escaped percent sign and an empty editorial comment open nothing.
    '^[note [^a %% b] \\% ]\n%}',
    '^[note [^a %% b] {##} ]\n#}',
  ])('does not report %j', (source) => {
    expect(offsets(source)).toEqual([])
  })

  it('reads a stack of 130,000 open brackets before a comment', () => {
    expect(() => offsets(`^[note ${'['.repeat(130000)}[^a %% b${']'.repeat(130001)}`)).not.toThrow()
  })
})
