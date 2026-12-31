import { describe, expect, it } from 'vitest'
import { fragmentValidator, validateTree } from '../src/ast-validate.ts'
import { AST_VERSION, type DocumentNode, type HeadingNode, type Node } from '../src/ast.ts'

const nested = (files: number, value: unknown): DocumentNode['children'] => {
  let children = [{ type: 'paragraph', children: [{ type: 'text', value }] }] as unknown as Node[]
  for (let at = files; at > 0; at--) children = [{ type: 'include', path: `l${at}.crv`, file: `l${at}.crv`, children } as unknown as Node]
  return children as DocumentNode['children']
}

const document = (children: DocumentNode['children']): object => ({ type: 'document', astVersion: AST_VERSION, children })

describe('the checks that a chain of includes puts off (C2-A-171)', () => {
  it.each([1, 2, 3, 4, 7])('refuse a bad value below %i includes, in a tree and in the result of a transform', (files) => {
    const validate = fragmentValidator([])
    expect(() => validateTree(document(nested(files, 'x')))).not.toThrow()
    expect(() => validate(nested(files, 'x'), [])).not.toThrow()
    expect(() => validateTree(document(nested(files, 1)))).toThrow(/value/)
    expect(() => validate(nested(files, 1), [])).toThrow(/value/)
  })

  const heading = (value: string): Node => ({ type: 'heading', level: 1, children: [{ type: 'text', value }] }) as unknown as Node

  it.each([2, 3, 6, 9])('keep the headings in document order around %i includes', (files) => {
    let children: Node[] = [heading('in')]
    for (let at = files; at > 0; at--) {
      children = [heading(`before ${at}`), { type: 'include', path: `l${at}.crv`, file: `l${at}.crv`, children } as unknown as Node,
        { type: 'block_quote', children: [heading(`after ${at}`)] } as unknown as Node]
    }
    const summary: { headings?: HeadingNode[] } = {}
    validateTree(document(children as DocumentNode['children']), undefined, undefined, [], undefined, summary as never)
    const levels = Array.from({ length: files }, (_, at) => at + 1)
    expect(summary.headings?.map(({ children: [text] }) => (text as { value: string }).value)).toEqual(
      [...levels.map((at) => `before ${at}`), 'in', ...levels.reverse().map((at) => `after ${at}`)])
  })

  it('refuse a chain of more than 16 files, and an include that holds itself', () => {
    expect(() => validateTree(document(nested(16, 'x')))).not.toThrow()
    expect(() => validateTree(document(nested(17, 'x')))).toThrow(/more than 16 included files/)
    const include = { type: 'include', path: 'a.crv', file: 'a.crv', children: [] as Node[] } as unknown as Node & { children: Node[] }
    include.children.push(include)
    expect(() => validateTree(document([include] as DocumentNode['children']))).toThrow(/more than 16 included files/)
  })
})

it('checks files at both nesting limits in a chain (C2-A-171)', () => {
  const wrap = (type: string, count: number, node: Node, fields: object = {}): Node => {
    let out = node
    for (let at = 0; at < count; at++) out = { type, ...fields, children: [out] } as unknown as Node
    return out
  }
  const paragraph = { type: 'paragraph', children: [wrap('strong', 200, { type: 'text', value: 'x' } as unknown as Node)] } as unknown as Node
  let children: Node[] = [wrap('block_quote', 199, paragraph)]
  for (let at = 0; at < 16; at++) {
    children = [wrap('block_quote', 199, { type: 'include', path: 'a.crv', file: 'a.crv', children } as unknown as Node)]
  }
  expect(() => validateTree(document(children as DocumentNode['children']))).not.toThrow()
})
