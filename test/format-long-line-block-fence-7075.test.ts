import { describe, expect, it } from 'vitest'
import { format, parse, render, write } from '../src/index.js'

const colons = (count: number): string => ':'.repeat(count)

/** C2-W-003: one run settles, and C2-B-123: each bare colon run in the body needs its backslash. */
function settles(source: string, expected: string): void {
  const once = format(source)
  expect(once).toBe(expected)
  expect(format(once)).toBe(once)
  expect(render(once)).toBe(render(source))
}

describe('carve-js#7075: a line block with a long fence and bare colon lines settles in one run', () => {
  it.each([4, 7, 120])('an open fence of %i colons', (count) => {
    settles(`${colons(count)} |\n:::\n:::\n:::`, '::: |\n\\:::\n\\:::\n\\:::\n:::\n')
  })

  it('runs of different lengths below an open fence', () => {
    settles([`${colons(120)} |`, colons(17), colons(30), colons(100)].join('\n'),
      `::: |\n\\${colons(17)}\n\\${colons(30)}\n\\${colons(100)}\n:::\n`)
  })

  it('text between the runs', () => {
    settles(`${colons(120)} |\na\n:::\nb\n::::\n\n:::\nc`, '::: |\na\n\\:::\nb\n\\::::\n\n\\:::\nc\n:::\n')
  })

  it('a closed fence', () => {
    settles(`${colons(7)} |\n:::\n:::\n:::\n${colons(7)}\n`, '::: |\n\\:::\n\\:::\n\\:::\n:::\n')
  })

  it('a line block in a quote and in a list item', () => {
    settles(`> ${colons(9)} |\n> :::\n> :::\n> :::\n`, '> ::: |\n> \\:::\n> \\:::\n> \\:::\n> :::\n')
    settles(`- ${colons(9)} |\n  :::\n  :::\n  :::\n`, '- ::: |\n  \\:::\n  \\:::\n  \\:::\n  :::\n')
  })

  it('escapes every run once in a tree without its source', () => {
    expect(write(parse(`${colons(7)} |\n:::\n\\:::\n:::\n:::`))).toBe('::: |\n\\:::\n\\:::\n\\:::\n\\:::\n:::\n')
  })
})
