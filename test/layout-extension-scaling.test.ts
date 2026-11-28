import { expect, it } from 'vitest'
import { parseWithLayout, tabsExtensions } from '../src/index.ts'
import { describeGrowth, growth } from './helpers/growth.ts'

// Linear work grows 16 times.
it('converts extension source positions in linear work across the layout walk', () => {
  const source = (count: number): string => '[r]: /target\n\n' + Array.from({ length: count }, (_, at) =>
    `:::: tabs\n::: tab "T${at}"\nsee [r].\n:::\n::::\n\n`).join('')
  const options = { extensions: tabsExtensions }
  const measured = growth((input: string) => parseWithLayout(input, options), [source(512), source(8192)], 25)
  expect(measured.ratio, describeGrowth(measured)).toBeLessThan(25)
}, 300_000)
