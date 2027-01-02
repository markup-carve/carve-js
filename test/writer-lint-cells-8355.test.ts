import { expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, write } from '../src/index.ts'

it.each(['**', '~~', '_', '~', '='])('keeps the %s fragments of a vertical span in their rows', mark => {
  for (const before of ['', '+ c |\n']) {
    const input = `| ${mark}a |\n${before}| ^ |\n+ b${mark} |\n`
    const { tree, layout } = parseWithLayout(input, { extensions: [] })
    expect(format(input)).toBe(input)
    expect(write(tree, { layout })).toBe(input)
    expect(write(tree, { layout, check: false })).toBe(input)
  }
})
