// C2-I-077 (carve#8481, carve#8467): a comment is reported where the brackets would form a label without it.
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const columns = (source: string): (number | undefined)[] =>
  lint(source).filter((entry) => entry.code === 'comment-in-reference-label').map((entry) => entry.range?.startOffset)

describe('comment-in-reference-label reads atoms and complete references first', () => {
  it.each([
    ['[`]`][k %% b]', 7],
    ['[[^][ %%]', 5],
    ['[x][ ][k %% b]', 8],
    ['![a][ ][k %% b]', 9],
    ['[x $`]`$][k %% b]', 11],
    ['[x {# ] #}][k %% b]', 13],
    ['[<http://a.b/]>][k %% b]', 18],
    ['[][[ %%]', 4],
    [':s[a][^k %% b]', 8],
    ['[[^\u00a0]][k %% b]', 9],
    [':[a](u)[^k %% b]', 10],
    // The open note makes `[^x]` an ordinary pair (C2-I-089).
    ['^[see [^x][label %% b]]', 16],
    ['*a*{k="["}[x][k %% b]', 15],
    ['> q\n> [`]`][k %% b]', 13],
    ['- [`]`][k %% b]', 9],
    ['| [`]`][k %% b] |', 9],
    // Each table cell is read on its own.
    ['| a %% hello | [x][a %% b] |', 20],
    // An escaped colon starts no extension.
    ['\\:s[x][k %% b]', 8],
    [':\\:s[x][k %% b]', 9],
    ['[x\u2028][k %% b]', 8],
    // No extension starts behind a word or a symbol, and a braced comment does not change that.
    ['foo{% a %}:s[x][k %% b]', 17],
    [':alpha::beta[x][k %% b]', 17],
    ['{^[a [x][^k %% b]]^}', 11],
    ['foo{% a\nb %}:s[x][k %% b]', 19],
    ['\\\\::s[x][k %% b]', 10],
    ['| a | b |\n+ ^[ | [x][^n %% b] |', 23],
    ['| a | b |\n+ `|` | [x][k %% b] |', 23],
    ['𝑎:s[x][k %% b]', 11],
    // The content of a snippet, a leaf extension and a title, also behind a table.
    ['| a |\n\n{$x}: [x][a %% b]', 18],
    ['::foo[[x][a %% b]]', 11],
    ['| a |\n+ b |\n\n::: note "[x|y][a %% b]"\n:::', 30],
    ['| a |\n+ b |\n\n::: panel "[x|y][a %% b]"\n:::', 31],
    ['z {x=[`a b`}][k %% b]', 15],
    // An atom that starts on an earlier line ends before the brackets.
    ['a `span\nend` [x][a %% `b`]', 18],
  ])('reports %j', (source, offset) => {
    expect(columns(source)).toEqual([offset])
  })

  it.each([
    '![a `][` %% b]',
    '[x][][ %%]',
    '[x][k][a %% b]',
    '[^x][ %%]',
    '![^a %% b]',
    '[x][@bob %% b]',
    '[x][a `]` %% b]',
    '[x] %% see [other][100%]',
    '| [ | ][k %% b] |',
    'a `b\n[x][k %% b]\nc`',
    '[^][k %% b]',
    '[x][a ` %% ` [ %% b]',
    '*word*{title="[^a ["} %% b]',
    '[x][a ` %% ]` %% b]',
    ':formula[^log[2 %% y]]',
    ':s[x][k %% b]',
    '| [x][a[ | %% b]',
    ':alpha:{.a}:s[^log[2 %% y]]',
    `:${'s'.repeat(300)}[^log[2 %% y]]`,
    '| a | b |\n+ [x][[ | y %% z] |',
    'foo {% a %}:s[x][k %% b]',
    '\\:{% a %}:s[x][k %% b]',
    '`a`:s[x][k %% b]',
    '{^^[a [x][^k %% b]]^}',
    '\\\\:s[x][k %% b]',
    '\\::s[x][k %% b]',
    '\\\\\\::s[x][k %% b]',
    '[x][a `\u00a0%% ` [ %% b]',
  ])('does not report %j', (source) => {
    expect(columns(source)).toEqual([])
  })
})
