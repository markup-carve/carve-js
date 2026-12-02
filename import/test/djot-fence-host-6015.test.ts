import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('ends an unclosed quoted code fence before the surrounding Djot div closer (carve-js#6015)', () => {
  const input = ':::\n> ````\n> x\n> ```\n:::\nafter\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe(':::\n> ````\n> x\n> ```\n> ````\n:::\n\nafter\n')
})

it.each([
  ['> > ', ':::', '````', '```'],
  ['- ', ':::', '````', '```'],
  ['> ', '::::', '`````', '````'],
])('closes a div after code in a completed host: %j %j %j %j', (host, div, open, short) => {
  const content = host === '- ' ? '  ' : host
  const input = `${div}\n${host}${open}\n${content}x\n${content}${short}\n${div}\nafter\n`
  const children = importDocument(input, { from: 'djot' }).document.children
  expect(children.map(child => child.type)).toEqual(['div', 'paragraph'])
})
