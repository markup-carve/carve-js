// C2-I-077, C2-B-234 (carve#8547): the block pass tells which lines a heading, a caption or a term holds, and where the
// text of each line starts.
import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { lint } from '../src/index.ts'

const offsets = (source: string): (number | undefined)[] =>
  lint(source).filter((entry) => entry.code === 'comment-in-reference-label').map((entry) => entry.range?.startOffset)

describe('comment-in-reference-label reads the lines of a content as the block pass does', () => {
  it.each<[string, number[]]>([
    // The marker behind a tab.
    ['\t== [x][k\n\t%% b]', []],
    ['\t== [x][k\n\t %% b]', [12]],
    ['\t== ![x %% ][\n\t %% b]', [16]],
    ['| a |\n\t^ [x][k\n\t%% b]', []],
    ['\t:: [x][k\n\t%% b]\n\t: d', []],
    // A quote inside an item.
    ['- > == ![x %% ][\n  >  %% b]', [22]],
    ['- > == ![x %% ][\n  > %% b]', []],
    ['- > == ![x %% ][\n>  %% b]', []],
    ['- > | a |\n  > ^ ![x %% ][\n  >  %% b]', [31]],
    // A marker with attributes, a footnote key with a `>`, and a block attached with `+`.
    ['-{.a} == ![x %% ][\n      %% b]', []],
    ['-{.a} == ![x %% ][\n       %% b]', [26]],
    ['[^a>b]: == ![x %% ][\n         %% b]', [30]],
    ['- a\n+\n== ![x %% ][\n%% b]', []],
    ['- a\n+\n== ![x %% ][\n %% b]', [20]],
    ['> a\n+\n{#id}\n   == ![x %% ][\n >     %% b]', [35]],
    // The `>` of a lazy line is text.
    ['- > {% ![x\n> %% foo\n%} %% ][\n%% b]', []],
    ['> a\n+\n| a |\n^ {% ![x\n > %% foo\n %} %% ][\n\t%% b]', []],
    ['- > {% ![x\n  > %% foo\n%} %% ][\n%% b]', [31]],
  ])('%j', (source, expected) => {
    expect(offsets(source)).toEqual(expected)
  })

  it('finds the same in an incremental lint when only the indent of a line changes', () => {
    const source = (indent: string): string => `one\n\n- > == ![x %% ][\n${indent}%% b]\n\ntwo\n`
    const session = createIncrementalLintSession()
    session.analyze(source('  > '))
    expect(session.analyze(source('  >  ')).diagnostics).toEqual(lint(source('  >  ')))
    expect(session.analyze(source('  > ')).diagnostics).toEqual(lint(source('  > ')))
  })
})
