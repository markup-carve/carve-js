import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

type From = 'html' | 'gfm'

/** The read-back parses the writer takes for an imported document, and what it writes. */
function written(input: string, from: From = 'html'): { parses: number, source: string, refused: boolean } {
  const imported = importDocument(input, { from })
  const { stats, output } = writeTreeWithStats(imported.tree, undefined)
  const refused = [...imported.diagnostics, ...output.diagnostics].some(({ code }) => code === 'writer-refused')
  return { parses: stats.parses, source: imported.source, refused }
}

const label = (content: string): string =>
  `|=<a|\nSee </#fig-x-a>.\n${content}\n|= A |= B |\n|={>^} A |\n\n> ![a](a.png)`
const labelSource = (content: string): string =>
  `\\|=[.\n${content}\n\\|= A |= B |\n\\|=\\{>^} A |\n\\> !\\[a\\](a.png)]{see}\n`
const repeated = (count: number, item: (index: number) => string): string =>
  Array.from({ length: count }, (_, index) => item(index)).join('')
/** Line breaks at uneven places. */
const gap = (index: number): string => (index * index * 7 + index * 3) % 11 < 4 ? '\n' : ' '

// carve#8675
it('takes the rounds of literal braces in a label several at once', () => {
  const input = (count: number): string => label(repeated(count, () => '{=x <b>q</b> '))
  expect(written(input(2)).source).toBe(labelSource('\\{=x *q* \\{=x *q*'))
  const few = written(input(50)), many = written(input(400))
  expect(many.source).toBe(labelSource(repeated(400, () => '\\{=x *q* ').trimEnd()))
  expect(few.parses).toBeLessThan(30)
  expect(many.parses).toBeLessThanOrEqual(few.parses + 12)
})

it('takes literal braces at uneven distances and of several kinds at once', () => {
  const openers = ['{=x', '{^a', 'a {.k', '{_u long', '{--']
  const input = (count: number): string =>
    label(repeated(count, (index) => `${openers[index * index % 7 % 5]} <b>q</b>${gap(index)}`))
  const few = written(input(50)), many = written(input(400))
  expect(few.parses).toBeLessThan(30)
  expect(many.parses).toBeLessThanOrEqual(few.parses + 12)
})
