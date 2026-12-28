// C2-W-088, C2-W-125 row one: a brace that an earlier round of the kind rescue escaped reads on into nothing,
// so it does not take the repair of a node behind another one.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { writtenAs } from './support/written-as.ts'

const TICKET = '|=<a|\nSee </#fig-x-a>.\n{=x <b>*}</b>. <s>~}</s> \n|= A |= B |\n|={>^} A |\n\n> ![a](a.png)'

describe('a kind rescue goes on past a brace of an earlier round (carve-js#6846)', () => {
  it.each([
    ['a strong and a strike', TICKET,
      '\\|=[.\n\\{=x {*\\*}*}. {~\\~}~}\n\\|= A |= B |\n\\|=\\{>^} A |\n\\> !\\[a\\](a.png)]{see}\n'],
    // carve#8732
    ['two emphases behind an unclosed brace', TICKET.replace('{=x <b>*}</b>. <s>~}</s> ', '{*x <em>/}</em> <em>/}</em>'),
      '\\|=[.\n\\{\\*x {/\\/}/} {/\\/}/}\n\\|= A |= B |\n\\|=\\{>^} A |\n\\> !\\[a\\](a.png)]{see}\n'],
    ['a brace among closers', `<p>${'<b>*}</b> '.repeat(6)}{=x ${'<b>*}</b> '.repeat(23)}</p>`,
      `${'{*\\*}*} '.repeat(6)}\\{=x ${'{*\\*}*} '.repeat(23).trimEnd()}\n`],
  ])('keeps the text of %s', (_name, html, source) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toEqual(writtenAs(source))
    expect(result.diagnostics.filter(({ code }) => code.endsWith('-unspellable'))).toEqual([])
  })
})
