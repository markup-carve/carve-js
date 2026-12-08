import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession, lint } from '../public/index.ts'

const BEFORE = [
  '= Chapter',
  '[ref]: https://example.test',
  '[^note]: A note.',
  'See [ref][] and [^note].',
  '> A quote',
  '- A list item',
  '|= Name |= Value |\n| one | two |',
  '%% carve-lint-disable-next-line bare-html-tag',
  'A <span> tag.',
]
const PROSE = ['x= Chapter', 'A plain line.', 'Hello, world!', 'Is this okay?', 'A simple sentence', 'Maybe.',
  'Café mañana.', '🙂 An emoji.']

function random(seed: number): () => number {
  let state = seed + 1
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0)
}

describe('incremental lint fact reuse', () => {
  it('matches full lint for 1,000 edits among shifted blocks and document-wide findings', () => {
    for (let sequence = 0; sequence < 1000; sequence++) {
      const next = random(sequence)
      const before = [...BEFORE]
      const at = next() % (before.length + 1)
      before.splice(at, 0, PROSE[next() % PROSE.length]!)
      const session = createIncrementalLintSession({ platforms: ['github'] })
      const source = `${before.join('\n\n')}\n`
      expect(session.analyze(source).diagnostics).toEqual(lint(source, { platforms: ['github'] }))
      for (let edit = 0; edit < 2; edit++) {
        const body = before[at]!
        const offset = next() % (body.length + 1)
        before[at] = `${body.slice(0, offset)}x${body.slice(offset)}`
        const changed = `${before.join('\n\n')}\n`
        expect(session.analyze(changed).diagnostics, `${sequence}:${edit}`).toEqual(lint(changed, { platforms: ['github'] }))
      }
    }
  })

  it('falls back when a paragraph edit introduces a document-wide reference', () => {
    const session = createIncrementalLintSession()
    session.analyze('x= Chapter\n\n[ref]: https://example.test\n')
    const source = 'See [ref][].\n\n[ref]: https://example.test\n'
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })
})
