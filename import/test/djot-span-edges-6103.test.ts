import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const djot = (input: string) => importDocument(input, { from: 'djot' })

describe('carve-js#6103: a Djot span keeps its edge whitespace at a block edge', () => {
  it('keeps the spaces of a span that is the whole paragraph', () => {
    const result = djot('[ a ]{.c}\n')
    expect(result.source).toBe('[ a ]{.c}\n')
    expect(result.diagnostics).toEqual([])
  })

  it('keeps the space of an empty span that starts a list item', () => {
    const result = djot('- [ ]{.c} a\n')
    expect(result.source).toBe('- [ ]{.c} a\n')
    expect(result.diagnostics).toEqual([])
  })

  it('still trims the alt line feed of a denied image fallback span (carve#7363)', () => {
    const result = djot('![\na](javascript:x){title=t}\n')
    expect(result.source).toBe('[a]{title=t}\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-destination-denied'])
  })

  it('trims a denied image fallback that an authored span wraps at the block edge', () => {
    expect(djot('[![\na](javascript:x){title=t}]{.c}\n').source).toBe('[[a]{title=t}]{.c}\n')
    expect(djot('[![a\n](javascript:x){title=t}]{.c}\n').source).toBe('[[a]{title=t}]{.c}\n')
    expect(djot('[ ![a](javascript:x){title=t} ]{.c}\n').source).toBe('[ [a]{title=t} ]{.c}\n')
  })

  it('still trims an HTML span at a block edge (C2-M-018)', () => {
    const result = importDocument('<p><span class="c"> a </span> b</p>', { from: 'html' })
    expect(result.source).toBe('[a ]{.c} b\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-whitespace-normalized'])
  })

  it('keeps the span text of 1000 Djot span variants', () => {
    const inner = [' a', 'a ', ' a ', '  a  ', ' ', '\ta\t', ' a b ', ' 1 ', ' `c` ', ' [ d ]{.e} ']
    const attrs = ['{.c}', '{#i}', '{k=v}', '{.c .d}']
    const place = [(s: string) => s, (s: string) => `x ${s}`, (s: string) => `${s} y`, (s: string) => `${s}${s}`]
    const wrap = [(s: string) => s, (s: string) => `- ${s}`, (s: string) => `- [ ] ${s}`, (s: string) => `> ${s}`,
      (s: string) => `1. ${s}`]
    for (let index = 0; index < 1000; index++) {
      const span = `[${inner[index % 10]!}]${attrs[Math.floor(index / 10) % 4]!}`
      const input = `${wrap[Math.floor(index / 40) % 5]!(place[Math.floor(index / 200) % 4]!(span))}\n`
      const result = djot(input)
      expect(result.source, input).toContain(span)
      expect(result.diagnostics.map(entry => entry.code), input).not.toContain('import-whitespace-normalized')
    }
  })
})
