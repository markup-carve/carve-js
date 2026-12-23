// C2-T-020: a finding on the opener of a claimed block has the path of the claimed node, also without positions
// (carve-js#6734).
import { describe, expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'
import { tabsExtensions } from '../src/extensions/tabs.ts'

const places = (source: string, positions: boolean) =>
  parseWithDiagnostics(source, { positions, extensions: [detailsExtension, ...tabsExtensions] }).diagnostics.map(({ code, path, range }) =>
    ({ code, path, range }))

describe.each([true, false])('findings on claimed blocks with positions: %s', (positions) => {
  it.each([
    [':::details!\n:::', [['fence-title-syntax', '/children/0']]],
    ['> :::details!\n> :::\n\n:::details!\n:::\n',
      [['fence-title-syntax', '/children/0/children/0'], ['fence-title-syntax', '/children/1']]],
    ['::::tabs\n:::tab "one"!\nx\n:::\n::::\n', [['fence-title-syntax', '/children/0/slots/tabs/0']]],
    [':::details!\nx\n', [['fence-title-syntax', '/children/0'], ['unclosed-container-fence', '/children/0']]],
  ])('locates those of %j', (source, expected) => {
    expect(places(source, positions).map(({ code, path }) => [code, path]).sort()).toEqual(expected)
  })
})

it('gives the opener text the same range with and without positions', () => {
  const range = { startOffset: 10, endOffset: 11 }
  for (const positions of [true, false]) expect(places(':::details!\n:::', positions)).toMatchObject([{ range }])
})
