// C2-W-010: the losses of one paragraph take no walk over the other blocks of the document, or over their losses.
import { afterEach, expect, it, vi } from 'vitest'
import { writeWithDiagnostics } from '../src/index.ts'
import { childNodes, type Block, type Inline } from '../src/ast.ts'
import { LostNodes } from '../src/write-lost-nodes.ts'

vi.mock('../src/ast.ts', async (load) => {
  const actual = await load<typeof import('../src/ast.ts')>()
  return { ...actual, childNodes: vi.fn(actual.childNodes) }
})

afterEach(() => { vi.restoreAllMocks() })

const text = (value: string): Inline => ({ type: 'text', value })
const mention: Inline = { type: 'mention', kind: 'user', target: 'bob' }
const split: Block = {
  type: 'paragraph', children: [text('a words'), { type: 'soft_break' }, text('\nb'), mention, text(' some words '), mention],
}
const code: Block = { type: 'paragraph', children: [text('q '), { type: 'code', value: 'x\n- y' }, text(' r')] }

function write(children: Block[]): ReturnType<typeof writeWithDiagnostics> {
  return writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
}

/** How often the write of `count` split paragraphs reads the children of a node, and looks up a loss. */
function reads(count: number): [children: number, losses: number] {
  vi.mocked(childNodes).mockClear()
  const has = vi.spyOn(LostNodes.prototype, 'has').mockClear()
  write(Array.from({ length: count }, () => structuredClone(split)))
  return [vi.mocked(childNodes).mock.calls.length, has.mock.calls.length]
}

it('reads the tree and the losses in step with the number of split paragraphs', () => {
  const [children, losses] = reads(8)
  const [manyChildren, manyLosses] = reads(32)
  expect(manyChildren / children).toBeLessThan(4.5)
  expect(manyLosses / losses).toBeLessThan(4.5)
})

it('names the losses of a split paragraph alone beside a code span with an opener line', () => {
  const { source, diagnostics } = write([code, split, code])
  expect(source).toBe('q `x\n- y` r\n\na words\n\nb@bob some words @bob\n\nq `x\n- y` r\n')
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/1/children/2/value', '/children/1/children/3'])
})
