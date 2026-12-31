// carve-js#7071: a comment is read again only where a label can start in front of it.
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

// The range of a comment starts at the space in front of it.
const offsets = (source: string): (number | undefined)[] =>
  lint(source).filter((entry) => entry.code === 'comment-in-reference-label').map((entry) => entry.range?.startOffset)

describe('C2-I-077: a label starts behind the last bracket that closes', () => {
  it.each<[string, number[]]>([
    ['![^[ %% ]', []],
    ['![^[ %% ]\n'.repeat(3), []],
    ['![^[ %% ]\n[^[ %% ]', [13]],
    // An escaped mark opens no image, so the footnote label behind it stands.
    ['\\![^a %% ]', [5]],
    ['\\\\![^a %% ]', []],
    ['[x][k %% b]', [5]],
    ['[x\\][k %% b]', []],
    ['[x\\\\][k %% b]', [7]],
    ['[x] [k %% b]', []],
    // The first line holds the `]` that closes behind the comment of the second.
    ['[^a\n%% b]', [4]],
    ['[^a] [b\n%% b]', []],
    ['[^a\\]\n%% b]', [6]],
  ])('%j', (source, expected) => {
    expect(offsets(source)).toEqual(expected)
  })
})
