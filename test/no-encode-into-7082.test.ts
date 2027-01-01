import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const native = Object.getOwnPropertyDescriptor(TextEncoder.prototype, 'encodeInto')!

beforeEach(() => {
  vi.resetModules()
  Reflect.deleteProperty(TextEncoder.prototype, 'encodeInto')
})

afterEach(() => { Object.defineProperty(TextEncoder.prototype, 'encodeInto', native) })

const SOURCES = [
  ['127 characters', 'a'.repeat(127) + '\n'],
  ['128 characters', 'a'.repeat(128) + '\n'],
  ['more than one part of ASCII', '*b* c\n\n'.repeat(1500)],
  ['a character of two bytes at the end', 'a'.repeat(200) + 'é\n'],
  ['a character of three bytes in the second part', 'a '.repeat(2100) + '€ *b* `c`\n'],
  ['a surrogate pair across two parts', 'a'.repeat(4095) + '😀 *b*\n'],
] as const

it.each(SOURCES)('carve-js#7082: a host without TextEncoder.encodeInto reads %s', async (_name, source) => {
  const minimal = await import('../public/index.ts')
  const read = (engine: typeof minimal) => ({
    written: engine.format(source), html: engine.render(source), findings: engine.lint(source), tree: engine.parse(source),
  })
  const without = read(minimal)
  Object.defineProperty(TextEncoder.prototype, 'encodeInto', native)
  vi.resetModules()
  const full = await import('../public/index.ts')
  expect(without).toEqual(read(full))
}, 60_000)

it('carve-js#7082: such a host finds the byte offsets of a long source', async () => {
  const { isAscii } = await import('../src/positions.ts')
  for (const [, source] of SOURCES) expect(isAscii(source)).toBe(/^[\x00-\x7f]*$/.test(source))
}, 60_000)
