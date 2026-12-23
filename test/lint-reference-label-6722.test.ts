// C2-I-077, C2-B-169: a part of a continued table cell starts behind the pipe that the table parser separates cells at,
// so a pipe between backticks inside a label ends no cell (carve-js#6722).
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const texts = (source: string): string[] => lint(source).filter((entry) => entry.code === 'comment-in-reference-label')
  .map(({ range }) => source.slice(range!.startOffset, range!.endOffset).trim())

describe('comment-in-reference-label in a continued table cell', () => {
  it.each<[string, string[]]>([
    ['| a |\n+ [x [^`|`]][k %% b] |\n', ['%% b]']],
    ['| a |\r\n+ [x [^`|`]][k %% b] |\r\n', ['%% b]']],
    ['> | a |\n> + [x [^`|`]][k %% b] |\n', ['%% b]']],
    ['| [x [^`|`]][k %% b] |\n+ a |\n', ['%% b]']],
    ['[^`]: | [x [^`|`]][k %% b] |\n  + a |\n', ['%% b]']],
    ['| a | c |\n+ [x][k %% b] | [y][k %% d] |\n', ['%% b]', '%% d]']],
    ['| a | c |\n+ [x | y][k %% b] |\n', []],
    ['| a | c |\n+ `[x | y][k %% b]` |\n', []],
    ['| a |\n+ [x \\| y][k %% b] |\n', ['%% b]']],
  ])('%j', (source, expected) => {
    expect(texts(source)).toEqual(expected)
  })

  it.each<[string, string[]]>([
    ['^[see\n[^x][label %% b]]\n', ['%% b]]']],
    ['^[see [^x][ref][y][k %% b]]\n', ['%% b]]']],
    ['[x\ny][k %% b]\n', ['%% b]']],
  ])('finds the comment behind an earlier line or an open note in %j', (source, expected) => {
    expect(texts(source)).toEqual(expected)
  })
})
