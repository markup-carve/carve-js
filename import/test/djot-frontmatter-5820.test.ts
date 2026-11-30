import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps Djot site frontmatter (carve-js#5820, 0.1 test/djot-import.test.ts)', () => {
  const result = importDocument('---\nkey: value\n---\n\nBody.', { from: 'djot' })
  expect(result.source).toBe('---\nkey: value\n---\n\nBody.\n')
  expect(result.document.children[0]?.type).toBe('frontmatter')
  expect(render(result.source)).toBe('<p>Body.</p>')
  for (const input of ['--- yaml\nkey: value\n---\n\nBody.', '--- YAML\nkey: value\n---\n\nBody.',
    '---\nkey: value\n---  \nBody.']) {
    expect(render(importDocument(input, { from: 'djot' }).source)).toBe('<p>Body.</p>')
  }
  const withRanges = importDocument('---\ntitle: x\n---\nBody', { from: 'djot', constructs: true })
  expect(withRanges.constructs).toContainEqual({ construct: 'yaml', node: 'frontmatter', status: 'preserved',
    range: { startOffset: 0, endOffset: 16 } })
  const breaks = importDocument('---\n\n---\nBody', { from: 'djot' })
  expect(breaks.document.children.filter(node => node.type === 'thematic_break')).toHaveLength(2)
  const commentsOnly = importDocument('---\n# comment\n---\nBody', { from: 'djot' })
  expect(commentsOnly.document.children[0]?.type).toBe('frontmatter')
  expect(render(commentsOnly.source)).toBe('<p>Body</p>')
  for (const root of ['{title: Example}', '{title: {en: Example}}', '{}', '- item', '[one, two]', '  title: Example']) {
    const collection = importDocument(`---\n${root}\n---\nBody`, { from: 'djot' })
    expect(collection.document.children[0]?.type).toBe('frontmatter')
    expect(render(collection.source)).toBe('<p>Body</p>')
  }
})
