// An expanded include puts the check of what follows off, so the checks that read the children of a node wait for it.
import { describe, expect, it } from 'vitest'
import { CarveTreeError, decodeTree } from '../src/index.ts'

const include = { type: 'include', path: 'a.crv', file: 'a.crv', children: [] }
const image = { type: 'image', src: 'a.png', alt: 'a', longDescription: [include] }

function refusal(second: unknown): [string, string] {
  const document = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', role: 'image', children: [image, second] }] }
  try {
    decodeTree(JSON.stringify(document))
  } catch (error) {
    expect(error).toBeInstanceOf(CarveTreeError)
    const { path, reason } = error as CarveTreeError
    return [String(path), String(reason)]
  }
  throw new Error('expected a refusal')
}

describe('a paragraph whose image holds an expanded include', () => {
  it.each([
    ['null', null, 'invalid-value'],
    ['an unknown type', { type: 'nope' }, 'unknown-node-type'],
  ])('refuses %s behind the image at its place', (_, second, reason) => {
    expect(refusal(second)).toEqual(['/children/0/children/1', reason])
  })

  it('still refuses text beside the image', () => {
    expect(refusal({ type: 'text', value: 'x' })).toEqual(['/children/0/children', 'reader-check'])
  })
})
