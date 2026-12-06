import { parse as parseDjot, parseEvents, renderHTML } from '@djot/djot'
import { micromark } from 'micromark'
import { EditMap } from 'micromark-util-edit-map'
import { expect, it } from 'vitest'

it('keeps host Djot and micromark parser objects unchanged after loading and using the importer', async () => {
  const events = parseEvents('x\ny\n')
  const block = Object.getPrototypeOf(events) as object
  events[Symbol.iterator]().next()
  const containers = Reflect.get(events, 'containers') as object[]
  const inline = Reflect.get(containers.at(-1)!, 'inlineParser') as object
  const inlinePrototype = Object.getPrototypeOf(inline) as object
  const matchers = Reflect.get(inline, 'matchers') as object
  const originals = [block, inlinePrototype, matchers, EditMap.prototype]
    .map(object => Object.getOwnPropertyDescriptors(object))
  const unchanged = () => {
    for (const [index, object] of [block, inlinePrototype, matchers, EditMap.prototype].entries()) {
      const current = Object.getOwnPropertyDescriptors(object)
      expect(Reflect.ownKeys(current).map(String), `object ${index} keys`).toEqual(Reflect.ownKeys(originals[index]!).map(String))
      for (const key of Reflect.ownKeys(current)) {
        const now = Object.getOwnPropertyDescriptor(object, key)!
        const earlier = Reflect.get(originals[index]!, key) as PropertyDescriptor
        expect(now.value, `object ${index} ${String(key)} value`).toBe(earlier.value)
      }
    }
  }
  const hostDjot = renderHTML(parseDjot('a ![b](c)\n'))
  const hostMarkdown = micromark('- [x] task\n')

  const { importDocument } = await import('../src/index.ts')
  const privateDjot = await import('@markup-carve/djot-importer')
  expect(privateDjot.parseEvents).not.toBe(parseEvents)
  unchanged()
  expect(importDocument('a ![b](c)\n', { from: 'djot' }).source).toContain('a ')
  importDocument('- [x] task\n', { from: 'markdown' })
  importDocument('- [x] task\n', { from: 'gfm', highlight: false })
  unchanged()
  expect(renderHTML(parseDjot('a ![b](c)\n'))).toBe(hostDjot)
  expect(micromark('- [x] task\n')).toBe(hostMarkdown)
}, 60_000)
