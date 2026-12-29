// carve-js#7015: parse5 8 indexes its stack of open elements from 64 elements on, and a slot in it can be empty.
import { defaultTreeAdapter, html, Parser, serialize, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes } from 'parse5'
import { describe, expect, it, vi } from 'vitest'
import { importDocument } from '../src/index.ts'
import { htmlFragmentParser } from '../src/html-parser.ts'
import { rawHtmlElements } from '../src/raw-html-elements.ts'

const read = (input: string): ReturnType<typeof importDocument> => importDocument(input, { from: 'html' })

function parsed(input: string, context = 'body'): string {
  const parser = htmlFragmentParser(defaultTreeAdapter.createElement(context, html.NS.HTML, []), false)
  parser.tokenizer.write(input, true)
  return serialize(parser.document.childNodes[0] as DefaultTreeAdapterTypes.Element)
}

describe('unpaired surrogates', () => {
  it('reads low surrogates in a row like a single one', () => {
    for (const run of ['\uDC00', '\uDC00\uDC00', '\uDC00\uDC00\uDC00', '\u{1F600}\uDC00\uDC00']) {
      const { source, diagnostics } = read(`<p>a${run}b</p>`)
      expect(source).toBe(`a${run}b\n`)
      expect(diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
    }
    expect(rawHtmlElements('<p id="\uDC00\uDC00">')).toMatchObject([{ attrs: [{ name: 'id', value: '\uDC00\uDC00' }] }])
  })
})

describe('the select rules at any depth', () => {
  // Each input reads the same inside few and many open elements.
  for (const input of [
    '<p>a<select><p>b</select>c',
    '<ul><li>a<select><li>b</select></ul>',
    '<button>a<select><button>b</select></button>',
    '<h1>a<select></h1><h2>b</h2></select>',
    '<table><tr><td><select><table><tr><td>a</table>b</select>c<td>d</table>',
    '<select><template><td>a</template><option>b<select>c',
    '<select><b><i><div>a</b>b</i>c</div></select>d',
  ]) {
    it(input, () => {
      const shallow = parsed(`<div>${input}`).slice('<div>'.length, -'</div>'.length)
      for (const depth of [61, 62, 63, 64, 65, 200]) {
        expect(parsed(`${'<div>'.repeat(depth)}${input}`)).toBe('<div>'.repeat(depth) + shallow + '</div>'.repeat(depth))
      }
    })
  }
})

it('keeps the elements of an option in a select as the context', () => {
  const input = '<option>foo<b>bold</b></option>'
  expect(parsed(input, 'select')).toBe(input)
})

describe('open elements that leave the middle of the stack', () => {
  it('keeps no slots of the outer elements it drops', () => {
    const slots = vi.spyOn(Parser.prototype, 'onStartTag')
    try {
      rawHtmlElements('<div>'.repeat(20_000))
      const { openElements } = slots.mock.contexts[0] as Parser<DefaultTreeAdapterMap>
      expect(openElements.items.length).toBeLessThan(2_000)
    } finally {
      slots.mockRestore()
    }
  })

  it('reads tables, templates and SVG as before after the stack was rebuilt', () => {
    const outer = `<table><tr><td>${'<div>'.repeat(3_000)}`
    const inner = '<svg><desc><p id=a><b id=b></desc></svg><template><i id=no></template></td><td id=c><tr id=d>'
    for (const count of [1, 3]) {
      const ids = rawHtmlElements(`${outer.repeat(count)}${inner}`).map(({ attrs }) => attrs[0]?.value)
      expect(ids).toEqual(['a', 'b', 'c', 'd'])
    }
  })

  it('passes the depth check with empty slots', () => {
    const input = `<div>${'<div>'.repeat(300)}<form>${'<div>'.repeat(5)}</form>${'<div>'.repeat(400)}`
    expect(() => read(`${input}x`)).toThrow('Foreign input exceeds the engine tree depth limit of 616')
  })

  it('finds each element once past the depth where outer ones are dropped', () => {
    const count = 2_000
    for (const unit of ['<div id=@>', '<p><b id=@>', '<table><tr><td><b id=@>', '<svg><desc id=@><b>', '<form id=@><div></form>']) {
      const input = Array.from({ length: count }, (_, at) => unit.replace('@', String(at))).join('')
      const ids = new Set(rawHtmlElements(`${input}<i id=last>`).map(({ attrs }) => attrs[0]?.value))
      expect(ids.size).toBe(count + 1)
    }
  })

  it('opens at most three equal formatting elements again after equal ones outside the cell were dropped', () => {
    const bold = '<b id=x>'
    const outer = `<div><i><u><s>${bold}${'<div>'.repeat(600)}<table><tr><td><div>`
    const cell = `${bold.repeat(4)}${'<div>'.repeat(60)}${bold.repeat(4)}${'</div>'.repeat(61)}${'<p>z</p>'.repeat(5)}`
    // The nine in the source, and three in each of the five paragraphs.
    expect(rawHtmlElements(outer + cell)).toHaveLength(24)
  })
})

it('ends the range of a text where an unfinished tag starts', () => {
  expect(read('<p>a <b').diagnostics).toMatchObject([
    { code: 'import-whitespace-normalized', range: { startOffset: 3, endOffset: 5 } },
  ])
})
