import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { lint, prepareLint, preparedLayout } from '../lint/lint.ts'

const TAILS = [
  '= Later\n',
  'A <span> tag.\n',
  '|= Name |= Qty |\n| one | 1 |\n',
  '[ref]: https://example.test\n\nSee [ref][].\n',
  '> A quote\n> still here\n',
]

describe('incremental parse preparation', () => {
  it('reuses unchanged block trees and adjusts later byte offsets without mutating an earlier result', () => {
    const session = createIncrementalLintSession()
    const first = session.analyze('= Before\n\nx= Chapter\n\nA <span> tag.\n')
    const oldTree = JSON.stringify(first.prepared.document)
    const source = '= Before\n\nxx= Chapter\n\nA <span> tag.\n'
    const changed = session.analyze(source)
    const fresh = prepareLint(source)
    expect(changed.prepared.document).toEqual(fresh.document)
    expect(preparedLayout(changed.prepared)).toEqual(preparedLayout(fresh))
    expect(changed.diagnostics).toEqual(lint(fresh))
    expect(lint(changed.prepared)).toEqual(lint(fresh))
    expect(changed.prepared.document.children[0]).toBe(first.prepared.document.children[0])
    expect(JSON.stringify(first.prepared.document)).toBe(oldTree)
  })

  it('agrees with fresh preparation across 1,000 prose edit sequences and following block types', () => {
    let seed = 0x670
    const random = (limit: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % limit
    }
    for (let sequence = 0; sequence < 1000; sequence++) {
      const session = createIncrementalLintSession()
      const tail = TAILS[random(TAILS.length)]!
      let body = ['x= Chapter', 'A plain line.', 'Hello, world!', 'Is this okay?'][random(4)]!
      let source = `= Before\n\n${body}\n\n${tail}`
      session.analyze(source)
      for (let edit = 0; edit < 3; edit++) {
        const at = random(body.length + 1)
        body = `${body.slice(0, at)}x${body.slice(at)}`
        source = `= Before\n\n${body}\n\n${tail}`
        const result = session.analyze(source)
        const fresh = prepareLint(source)
        expect(result.prepared.document, `${sequence}:${edit}`).toEqual(fresh.document)
        expect(preparedLayout(result.prepared), `${sequence}:${edit}`).toEqual(preparedLayout(fresh))
        expect(result.diagnostics, `${sequence}:${edit}`).toEqual(lint(fresh))
      }
    }
  })

  it('reparses when a changed plain paragraph could acquire an abbreviation expansion', () => {
    const session = createIncrementalLintSession()
    session.analyze('= Before\n\nx= Chapter\n\n*[NEW]: New Expansion\n')
    const source = '= Before\n\nNEW x= Chapter\n\n*[NEW]: New Expansion\n'
    const actual = session.analyze(source)
    const fresh = prepareLint(source)
    expect(actual.prepared.document).toEqual(fresh.document)
    expect(preparedLayout(actual.prepared)).toEqual(preparedLayout(fresh))
    expect(actual.diagnostics).toEqual(lint(fresh))
  })
})
