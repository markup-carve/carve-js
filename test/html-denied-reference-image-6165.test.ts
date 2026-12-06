import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

const image = '<img src="javascript:x" alt="q" data-carve-ref="a]b" data-carve-ref-collapsed>'

it('C2-M-051: unwraps a denied image and clears its former block-image role', () => {
  const result = importDocument(`<p>${image}</p>`, { from: 'html' })
  expect(result.source).toBe('q\n')
  expect(result.tree.children[0]).toEqual({ type: 'paragraph', children: [{ type: 'text', value: 'q' }] })
  expect(result.diagnostics.map(({ code }) => code)).toEqual(['import-destination-denied', 'import-carrier-ignored'])
})

it('C2-M-043: keeps the caption with the fallback paragraph in a figure group', () => {
  const result = importDocument(`<figure>${image}<figcaption>c</figcaption></figure>`, { from: 'html' })
  expect(result.source).toBe('::: figure\nq\n:::\n^ c\n')
  expect(result.tree.children[0]?.type).toBe('figure_group')
})
