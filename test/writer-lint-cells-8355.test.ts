import { expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, write } from '../src/index.ts'

it.each(['**', '~~', '_', '~', '='])('uses the emitted row when a vertical span joins %s fragments', mark => {
  for (const before of ['', '+ c |\n']) {
    const input = `| ${mark}a |\n${before}| ^ |\n+ b${mark} |\n`
    const { tree, layout } = parseWithLayout(input, { extensions: [] })
    const opener = mark.split('').map(ch => '\\' + ch).join('')
    const joined = before ? 'a c b' : 'a b'
    const expected = `| ${opener}${joined}${mark} |\n${before ? '+ |\n' : ''}| ^ |\n+ |\n`
    expect(format(input)).toBe(expected)
    expect(write(tree, { layout })).toBe(expected)
    expect(write(tree, { layout, check: false })).toBe(expected)
    expect(format(expected)).toBe(expected)
  }
})
