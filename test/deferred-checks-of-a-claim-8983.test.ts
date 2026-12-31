import { describe, expect, it } from 'vitest'
import { fragmentValidator, validateTree } from '../src/ast-validate.ts'
import { AST_VERSION, type DocumentNode, type Node } from '../src/ast.ts'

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
})
