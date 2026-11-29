import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7098: known GFM inline HTML', () => {
  it('ports the 0.1 strong, underline, and abbreviation assertions', () => {
    // test/a-markdown-import-uses-writer-spelling-for-inline-and-container-cases.test.ts
    expect(fromGfm('foo \\A <b>hi</b>\n')).toBe('foo \\A *hi*\n')
    expect(fromGfm('<abbr title="NATO">word</abbr>\n')).toBe('[word]{abbr=NATO}\n')
    // tests/AClosingUnderlineTagSurvivesFollowingSlashesTest.php
    expect(fromGfm('<u>z</u>/y/\n')).toBe('{_z_}\\/y/\n')
  })

  it('keeps unmatched inline tags on the raw HTML path', () => {
    expect(fromGfm('a </b> close\n')).toBe('a `</b>`{=html} close\n')
    expect(fromGfm('a <b>open\n')).toBe('a `<b>`{=html}open\n')
  })

  it('does not pair semantic tags across table cells', () => {
    expect(fromGfm('| <b>x | y</b> |\n|---|---|\n'))
      .toBe('|= `<b>`{=html}x |= y`</b>`{=html} |\n')
  })

  it('maps 1,000 known inline tags inside paragraphs and containers', () => {
    for (let index = 0; index < 1000; index++) {
      const tag = index % 2 === 0 ? 'b' : 'u'
      const prefix = ['', '> ', '- '][index % 3]!
      const input = `${prefix}a${index} <${tag}>x${index}</${tag}>\n`
      const source = fromGfm(input)
      expect(source, input).not.toContain('{=html}')
      expect(render(source), input).toContain(tag === 'b' ? `<strong>x${index}</strong>` : `<u>x${index}</u>`)
    }
  })
})
