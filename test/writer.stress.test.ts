// Writer cases that take seconds; outside the everyday run, `npm run test:stress` runs them, and CI does.
import { expect, it } from 'vitest'
import { writeWithDiagnostics } from '../public/index.ts'
import type { Block, DocumentNode } from '../src/ast.ts'
import { format, parse, treesEqual } from '../src/index.ts'
import { allParts, misreportedComments } from './support/late-comments.ts'
import { misreadLinks, surroundings } from './support/refused-links.ts'

// C2-W-088 (carve-js#5283, option B): the rounds are bounded by the kinds, so the chain completes and reads back
// instead of reaching the repair limit of C2-W-133 (carve-js#5366 tracks its time).
it('C2-W-133: a long repeated reference label chain completes without a refusal', () => {
  const source = `x ${'[a][\\]'.repeat(4_000)}`
  expect(treesEqual(parse(format(source)), parse(source))).toBe(true)
}, 20_000)

// carve-js#5572: more than about 125,000 inline children in one block overflowed the stack.
it('C2-W-010: a paragraph and a quote of about 140,000 inline children format back to themselves', () => {
  const paragraph = 'a *b* '.repeat(70_000)
  expect(format(paragraph)).toBe(`${paragraph.trimEnd()}\n`)
  const quote = '> a\n'.repeat(100_000)
  expect(format(quote)).toBe(quote)
}, 120_000)

it('C2-W-124: two split paragraphs around 130,000 others are reported at their own places', () => {
  const paragraph = (value: string): Block => ({ type: 'paragraph', children: [{ type: 'text', value }] })
  const between = Array.from({ length: 130_000 }, () => paragraph('x'))
  const children = [paragraph('x\0y'), ...between, paragraph('x\0y')]
  const { diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', extensions: [], children } as DocumentNode)
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value', '/children/130001/children/0/value'])
}, 120_000)

it('C2-W-117: reports each braced comment that no reading of the source gives back behind a line comment', () => {
  expect(misreportedComments(allParts)).toEqual([])
}, 120_000)

it.each(surroundings)('C2-H-163: a refused link reads back as the same text without a link in %s', (_name, around) => {
  const sides = ['', '_', '_v2_', 'x', '_x', '.', '.org', '._', '.a_', '@e.org_v_', 'www.', '://e.org', '-_', '@']
  expect(misreadLinks(sides, around)).toEqual([])
}, 120_000)
