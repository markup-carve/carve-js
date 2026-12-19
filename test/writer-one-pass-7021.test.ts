import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../public/index.ts'
import * as blocks from '../src/ast-blocks.ts'
import * as core from '../src/core-read.ts'
import * as reader from '../src/write-readback.ts'
import { onePass } from '../scripts/one-pass/writer.ts'

afterEach(() => { vi.restoreAllMocks() })

describe('carve#7021 direct escape experiment', () => {
  it('keeps the switch out of both public writer paths', () => {
    const options = { alignTables: false, directSpelling: true }
    expect(api).not.toHaveProperty('onePass')
    expect(() => api.format('a', options)).toThrow(api.CarveOptionError)
    expect(() => api.write(api.parse('a'), options)).toThrow(api.CarveOptionError)
  })

  it('does not probe a candidate or change the supplied tree and layout', () => {
    const parsed = api.parseWithLayout('[a][] and ![a][] and ![a \\] b](url)\n\n[a]: /u\n')
    const original = structuredClone(parsed)
    const chunk = vi.spyOn(reader, 'parseChunk')
    const label = vi.spyOn(blocks, 'inlineContent')
    const document = vi.spyOn(core, 'readCore')
    onePass(parsed.tree, { layout: parsed.layout })
    expect(chunk).not.toHaveBeenCalled()
    expect(label).not.toHaveBeenCalled()
    expect(document).not.toHaveBeenCalled()
    expect(parsed).toEqual(original)
  })

  it.each([
    '  [^n]: y\n',
    '*[guide]\\: x* y\n\n[guide]: /guide\n',
    'x \\{#a} z\n',
    'A{/B \\[A/}B](/u)\n',
    'a ----> b <====> c\n',
    '::: figure\n![a](a.png)\n^ A \\#\n:::\n',
    '*a {/b\\*/}\n',
  ])('keeps the tree at a context boundary in %j', input => {
    const { tree, layout } = api.parseWithLayout(input)
    expect(api.treesEqual(tree, api.parse(onePass(tree, { layout })))).toBe(true)
  })

  it('measures a different spelling without making it the default', () => {
    const input = '![a][ ]\n\\^ cap\n'
    const { tree, layout } = api.parseWithLayout(input)
    const direct = onePass(tree, { layout })
    expect(direct).toBe('!\\[a][ ]\n\\^ cap\n')
    expect(api.treesEqual(tree, api.parse(direct))).toBe(true)
    expect(api.format(input)).toBe(input)
  })
})
