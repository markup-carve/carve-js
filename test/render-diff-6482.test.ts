import { expect, it } from 'vitest'
import { decodeTree, parse, renderDiff } from '../src/index.ts'

function itemWithAttribute(key: string, value = 'x') {
  const tree = parse('1. B\n', { positions: false })
  const list = tree.children[0]
  if (list?.type !== 'list' || list.children[0]?.type !== 'list_item') throw new Error('expected an ordered list item')
  list.children[0].attrs = { keyValues: [[key, value]] }
  return decodeTree(JSON.stringify(tree))
}

it('adds the live ordinal when an unrelated attribute ends in value', () => {
  const before = parse('1. A\n2. B\n', { positions: false })
  const html = renderDiff(before, itemWithAttribute('data-value'))
  expect(html).toBe('<ol>\n  <li><del class="carve-diff">A</del></li>\n' +
    '  <li><del class="carve-diff">B</del></li>\n' +
    '  <li value="1" data-value="x"><ins class="carve-diff">B</ins></li>\n</ol>')
})

it('does not confuse attribute text with an authored value', () => {
  const before = parse('1. A\n2. B\n', { positions: false })
  const html = renderDiff(before, itemWithAttribute('title', 'other value=2'))
  expect(html).toContain('<li value="1" title="other value=2">')
})

it('keeps an authored value attribute', () => {
  const before = parse('1. A\n2. B\n', { positions: false })
  const html = renderDiff(before, itemWithAttribute('value'))
  expect(html).not.toContain('<li value="1" value=')
  expect(html).toContain('<li value="x">')
})
