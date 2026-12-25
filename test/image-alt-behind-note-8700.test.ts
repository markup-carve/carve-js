// carve#8700: beside an open `^[` an alt text takes the first of its forms that reads back where the image stands (C2-W-005, C2-W-097).
import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, write } from '../src/index.ts'

const PARTNERS = '^[![[^ x][^y[x]]](u)'

describe('carve#8700: alt text behind an open note', () => {
  it.each([
    ['every bracket has a partner', `${PARTNERS}\n`],
    ['the pair takes the escape', '^[![[^ x\\][]]xx](u)\n'],
    ['two images', `${PARTNERS} and ^[![[^ z][^y[z]]](u)\n`],
    ['text of two and three bytes before it', `é → 😀 ${PARTNERS} é\n`],
    ['a cell', `| a | ${PARTNERS} |\n`],
    ['a pipe in a cell', '| ^[![[^ x\\|][^y[x]]](u) | y |\n'],
    ['a list item', `- ${PARTNERS}\n- b\n`],
    ['two lines in a quote', '> ^[![[^ x][^y\n> [x]]](u)\n'],
    ['a caption', `![a](b)\n^ ${PARTNERS}\n`],
  ])('C2-W-097: keeps the alt with %s', (_name, source) => {
    expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
    expect(write(parse(source))).toBe(source)
  })

  it('C2-W-005: decides each leaf block alone, and escapes where no note is open', () => {
    const source = `${`${PARTNERS}\n\n`.repeat(20)}![\\[^ x\\]\\[^y\\[x\\]\\]](u)\n`
    expect(format(source)).toBe(source)
    const list = `${`- ${PARTNERS}\n`.repeat(20)}- ![\\[^ x\\]\\[^y\\[x\\]\\]](u)\n`
    expect(format(list)).toBe(list)
  })

  it('C2-W-005: decides each alt of a leaf where one of them keeps its escapes', () => {
    const source = `^[note] ![\\[^ x\\]\\[^y\\[x\\]\\]](u)${` ${PARTNERS}`.repeat(21)}\n`
    expect(format(source)).toBe(source)
  })

  it('C2-W-075: keeps the raw text of a reference around an image', () => {
    const source = '^[[![\\[^ x\\]\\[^y\\[x\\]\\]](u)][KEY]\n\n[KEY]: v\n'
    expect(format(source)).toBe(source)
  })

  it('C2-W-068: keeps the columns of an aligned table', () => {
    const [first, second] = format(`| ${PARTNERS} | y |\n| x | z |\n`, { alignTables: true }).split('\n')
    expect(first!.lastIndexOf('|')).toBe(second!.lastIndexOf('|'))
  })
})
