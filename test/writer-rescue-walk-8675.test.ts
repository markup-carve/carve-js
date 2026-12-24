import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { render } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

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
  expect(written(input(2)).source).toEqual(writtenAs(labelSource('\\{=x *q* \\{=x *q*')))
  const few = written(input(50)), many = written(input(400))
  expect(many.source).toEqual(writtenAs(labelSource(repeated(400, () => '\\{=x *q* ').trimEnd())))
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

// carve#8709: the round that comes to the first `{t` also asks for the brace in front of all others.
it('leaves a brace of a sort no round has asked for to a single round', () => {
  const run = (count: number, brace: string): string => repeated(count, () => `${brace} `)
  const { source } = written(`<mark>{=x {t {t ${run(6, '{=x')}<b>a</b> ${run(3, '{=x')}z</mark>`)
  expect(source).toEqual(writtenAs(`{=\\{=x {t \\{t ${run(6, '\\{=x')}*a* ${run(3, '\\{=x')}z=}\n`))
})

// carve#8683
it('takes alternating braces and closers several rounds at once', () => {
  const item = '{=x <b>*}</b>', taken = '\\{=x {*\\*}*}'
  const inLabel = (count: number): string => label(repeated(count, (index) => item + gap(index)))
  expect(written(inLabel(3)).source).toEqual(writtenAs(labelSource(`${taken}\n${taken} ${taken}`)))
  const few = written(inLabel(50)), many = written(inLabel(400))
  expect(few.parses).toBeLessThan(40)
  expect(many.parses).toBeLessThanOrEqual(few.parses + 12)
  const onLine = (count: number): string => `<p>${repeated(count, () => `${item} `)}</p>`
  const short = written(onLine(50)), long = written(onLine(400))
  expect(long.source).toEqual(writtenAs(`${repeated(400, (index) => `${index < 3 ? '' : '\\'}{=x {*\\*}*} `).trimEnd()}\n`))
  expect(short.parses).toBeLessThan(25)
  expect(long.parses).toBeLessThanOrEqual(short.parses + 12)
})

it('leaves a star bare that no round asks for, between items that a walk escapes', () => {
  const items = repeated(6, () => '{=x <b>*}</b> ')
  const bare = '{=x {*\\*}*} ', taken = `\\${bare}`
  const { source } = written(`<p>${items}a * b ${items}</p>`)
  expect(source).toEqual(writtenAs(`${bare.repeat(3)}${taken.repeat(3)}a * b ${taken.repeat(6).trimEnd()}\n`))
})

it('ends a jump where an extra or a missing brace shifts the walk', () => {
  const words = 'a a a a ', closer = '<b>*}</b> ', opener = `${words}{=x ${words}`, item = opener + closer
  const { source } = written(`<p>${item.repeat(8)}${opener}${item}${words}${closer}${item}</p>`)
  const strong = '{*\\*}*}', bare = `${opener}${strong} `, taken = `${words}\\{=x ${words}${strong}`
  expect(source).toEqual(writtenAs(`${bare.repeat(3)}${`${taken} `.repeat(5)}${opener}${taken} ${words}${strong} ${taken}\n`))
})

// carve-js#6846: two closers in a row look like a walk of their own, which would pass the braces between the items.
it('stops at a brace between two closers in a row', () => {
  const item = 'a a a a {~x <b>*}</b> ', strong = '{*\\*}*}', taken = `a a a a \\{~x ${strong}`
  const { source } = written(`<p>${item.repeat(9)}<b>*}</b> ${item}<b>*}</b> ${item.repeat(2)}</p>`)
  const bare = `a a a a {~x ${strong} `.repeat(3)
  expect(source).toEqual(writtenAs(`${bare}${`${taken} `.repeat(6)}${strong} ${taken} ${strong} ${taken} ${taken}\n`))
})

it('takes a brace and two closers per item several rounds at once', () => {
  const input = (count: number): string => `<p>${'{=x <b>*}</b> <b>*}</b> '.repeat(count)}</p>`
  const few = written(input(25)), many = written(input(200))
  expect(few.parses).toBeLessThan(30)
  expect(many.parses).toBeLessThanOrEqual(few.parses + 12)
})

// The single rounds stop asking at an item without its brace. A jump that lands behind it has placed escapes of its own.
it('takes no jump past an item that lacks its brace', () => {
  const words = 'a b c d e f g h ', item = `${words}{*x ${words}<em>/}</em> `
  const input = (count: number): string => label(`${item.repeat(count)}${words}<em>/}</em> ${item.repeat(2)}`)
  const lossesOf = (count: number): number =>
    importDocument(input(count), { from: 'html' }).diagnostics.filter(({ code }) => code === 'structure-unspellable').length
  expect(lossesOf(8)).toBe(lossesOf(1))
})

const unescaped = (line = ''): string => line.replaceAll('\\', '')
const nest = (depth: number, text: string): string => '['.repeat(depth) + text + ']'.repeat(depth)
const nests = (depth: number): string =>
  `${nest(depth, '*/}^[x]')}\n|=<a|\nSee </#fig-x-a>.\n${nest(depth, '*a*')}\n|= A |= B |\n|={>^} A |\n\n> ![a](a.png)`

// carve-js#6829
it('takes the rounds of nested literal brackets several at once', () => {
  expect(unescaped(written(nests(3)).source.split('\n')[2])).toBe(unescaped('\\[\\[\\[\\*a*\\]\\]\\]'))
  const few = written(nests(100)), many = written(nests(800))
  expect(unescaped(many.source.split('\n')[2])).toBe(unescaped(`${'\\['.repeat(800)}\\*a*${'\\]'.repeat(800)}`))
  expect(few.parses).toBeLessThan(60)
  expect(many.parses).toBeLessThanOrEqual(few.parses + 40)
})

it('writes a nest of literal brackets that used to spend the work budget', () => {
  const { source, refused } = written(nests(1600))
  expect(refused).toBe(false)
  expect(unescaped(source.split('\n')[2])).toBe(unescaped(`${'\\['.repeat(1600)}\\*a*${'\\]'.repeat(1600)}`))
})

// C2-I-118
it('reads back two nests past the depth cap', () => {
  const { source, refused } = written(`<p>${nest(226, '^[n')}\n|=<a|\nSee </#fig-x-a>.\n${nest(226, '*/}^[x]')}</p>`)
  expect(refused).toBe(false)
  expect(render(source)).toContain(nest(226, '*/}^[x]'))
})
