// C2-A-039, C2-L-011: the first node of an authored id in document order wins, also beside footnote bodies.
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

function duplicates(source: string): [string | undefined, number | undefined][] {
  return lint(source).filter((entry) => entry.code === 'duplicate-id').map((entry) => [entry.path, entry.range?.startOffset])
}

describe('duplicate-id in document order (#6696)', () => {
  it.each([
    ['an inline note before a span', '^[[]{#a}][]{#a}', '/children/0/children/1', 12],
    ['an unused definition before a span', '[^n]: []{#a}\n\n[]{#a}', '/children/1/children/0', 17],
    ['a referenced definition before a span', '[^n]: []{#a}\n\n[^n][]{#a}', '/children/1/children/1', 21],
    ['a code span in the note', '^[`x`{#a}][]{#a}', '/children/0/children/1', 13],
    ['the spans in a quote', '> ^[[]{#a}][]{#a}', '/children/0/children/0/children/1', 14],
    ['a span before an unused definition', '[]{#a}\n\n[^n]: []{#a}', '/children/1/children/0/children/0', 17],
    ['a duplicate definition that loses', '[^n]: x\n\n[^n]: []{#a}\n\n[]{#a}\n\n[^n]', '/children/2/children/0', 26],
  ])('reports the later id: %s', (_name, source, path, start) => {
    expect(duplicates(source)).toEqual([[path, start]])
  })

  it('reports each later id once', () => {
    expect(duplicates('^[[]{#a}[]{#a}][]{#a}').map(([path]) => path))
      .toEqual(['/children/0/children/0/children/1', '/children/0/children/1'])
  })

  it('compares one view of a claimed fence in an unused definition', () => {
    expect(duplicates('[^n]: a\n\n  {#a}\n  ```mermaid\n  graph\n  ```\n')).toEqual([])
  })
})
