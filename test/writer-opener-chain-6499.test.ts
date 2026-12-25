// carve-js#6499: a repeated kind-rescue round escapes every earlier `{m` that would take the owner's closer in turn.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

function written(text: string): { source: string, parses: number, losses: number } {
  const inner = { type: 'superscript', children: [{ type: 'text', value: '^}' }] }
  const outer = { type: 'superscript', children: [inner, { type: 'text', value: text }] }
  const tree = { type: 'document', children: [{ type: 'paragraph', children: [outer] } as Node] } as DocumentNode
  const { output, stats } = writeTreeWithStats(tree, undefined)
  return { source: output.source, parses: stats.parses, losses: output.diagnostics.length }
}

describe('C2-W-088, C2-W-125: a run of braced openers that take the owner closer in turn (carve-js#6499)', () => {
  it('writes the ticket reproduction as before', () => {
    expect(written('\\{^\\{^\\{^').source).toEqual(writtenAs('{^{^\\^}^}\\\\\\{^\\\\\\{^\\\\\\{^^}\n'))
  })

  it.each([
    ['a backslash before `{^`', '\\{^', '\\\\\\{^'],
    ['a letter and a backslash before `{^`', 'x\\{^', 'x\\\\\\{^'],
  ])('%s: the parses do not grow from 8 to 128', (_name, unit, spelled) => {
    const few = written(unit.repeat(8))
    const many = written(unit.repeat(128))
    expect(many.source).toEqual(writtenAs(`{^{^\\^}^}${spelled.repeat(128)}^}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })

  it('stops at a glued pair and keeps its bytes', () => {
    expect(written('{^^}\\{^\\{^\\{^').source).toEqual(writtenAs('{^{^\\^}^}{^^}\\\\\\{^\\\\\\{^\\\\\\{^^}\n'))
  })
})
