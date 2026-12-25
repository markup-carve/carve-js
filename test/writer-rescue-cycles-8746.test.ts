// carve#8746 (C2-W-088): the kind rescue takes the rounds of repeated items at once, however many closers stand behind a brace.
import { writtenAs } from './support/written-as.ts'
import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const STRONG = '<b>*}</b> ', STRIKE = '<s>~}</s> '
const FOUR = `{=x ${STRONG.repeat(4)}`
const inParagraph = (items: string): string => `<p>${items}</p>`
const inLabel = (items: string): string =>
  `|=<a|\nSee </#fig-x-a>.\n${items}\n|= A |= B |\n|={>^} A |\n\n> ![a](a.png)`

function parses(html: string): number {
  return writeTreeWithStats(importDocument(html, { from: 'html' }).tree, undefined).stats.parses
}

it('keeps the source of four braces with four closers each', () => {
  const { source, diagnostics } = importDocument(inParagraph(FOUR.repeat(4)), { from: 'html' })
  const item = `{=x ${Array.from({ length: 4 }, () => '{*\\*}*}').join(' ')}`
  expect(source).toEqual(writtenAs(`${[item, item, item, item].join(' \\')}\n`))
  expect(diagnostics.filter(({ code }) => code.endsWith('-unspellable'))).toEqual([])
})

it.each([
  ['four equal closers', FOUR, inParagraph],
  ['eight equal closers', `{=x ${STRONG.repeat(8)}`, inParagraph],
  ['closers of two kinds', `{=x ${STRONG}${STRIKE}${STRONG}`, inParagraph],
  ['two braces, one of which stays bare,', `{=x ${STRONG}{~y ${STRIKE}${STRONG}`, inParagraph],
  ['four equal closers in a label', FOUR, inLabel],
  ['closers of two kinds in a label', `{=x ${STRONG}${STRIKE}`, inLabel],
])('takes %s in parses that do not grow with the items', (_name, item, wrap) => {
  const few = parses(wrap(item.repeat(20)))
  expect(few).toBeLessThan(40)
  expect(parses(wrap(item.repeat(80)))).toBeLessThanOrEqual(few + 8)
})
