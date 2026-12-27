import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { rawHtmlElements } from '../src/raw-html-elements.ts'

function read(html: string, rawHtml = true): string {
  return importDocument(html, { from: 'html', rawHtml }).source
}

// Expected outputs are carve-rs (html5ever) on the same input.
describe('carve-js#6062: select content follows the current HTML parsing rules (C2-M-002)', () => {
  it('keeps the ticket reproduction and an empty report', () => {
    const result = importDocument('<select><a href="/u">t</a></select>', { from: 'html', rawHtml: true })
    expect(result.source).toBe('```=html\n<select><a href="/u">t</a></select>\n```\n')
    expect(result.diagnostics).toEqual([])
  })

  it.each([
    ['<select><option><span>s</span></option></select>', '```=html\n<select><option><span>s</span></option></select>\n```\n'],
    ['<div><select><b>b</b></select></div>', ':::\n```=html\n<select><b>b</b></select>\n```\n:::\n'],
    ['<form><select><div>d</div></select></form>', ':::\n```=html\n<select><div>d</div></select>\n```\n:::\n'],
    ['<div><select><br></div>after\n', ':::\n```=html\n<select><br>after\n</select>\n```\n:::\n'],
    ['<select><option>a<option>b<optgroup><option>c</select>',
      '```=html\n<select><option>a</option><option>b</option><optgroup><option>c</option></optgroup></select>\n```\n'],
    ['<select><input>x', '`<select></select>`{=html}`<input>`{=html}x\n'],
    ['<select><select>x', '`<select></select>`{=html}x\n'],
    ['<table><tr><td><select><a>t</a></select></td></tr></table>', '| `<select><a>t</a></select>`{=html} |\n'],
    ['<p>a<select><hr>b</select></p>', 'a`<select><hr>b</select>`{=html}\n'],
  ] as const)('reads %s', (html, source) => {
    expect(read(html)).toBe(source)
  })

  it.each([
    ['in a shallow tree', ''],
    ['past the depth limit', '<div>'.repeat(1000)],
  ])('finds the ids and links inside a select %s', (_name, before) => {
    const found = rawHtmlElements(`${before}<select><p id=x>y</p><a href=/u>t</a></select>`)
    expect(found.map(({ tagName }) => tagName).sort()).toEqual(['a', 'p'])
  })

  it.each<[string, boolean]>([
    ['<object>', true], ['<applet>', true], ['<marquee>', true], ['<table><tr><td>', true], ['<table><tr><th>', true],
    ['<table><caption>', true], ['<ul>', false], ['<ol>', false], ['<button>', false],
    ...['desc', 'foreignObject', 'title'].map((name): [string, boolean] => [`<svg><${name}><svg>`, true]),
    ...['mi', 'mn', 'mo', 'ms', 'mtext', 'annotation-xml encoding=text/html']
      .map((name): [string, boolean] => [`<math><${name}><svg>`, true]),
    ['<math><annotation-xml><math>', false],
  ])('keeps the scope that ends at %s when outer elements are dropped', (boundary, opens) => {
    for (const depth of [8, 800]) {
      const inner = boundary.endsWith('<svg>') || boundary.endsWith('<math>') ? '<g>' : '<div>'
      const found = rawHtmlElements(`<select>${boundary}${inner.repeat(depth)}<p></p><textarea></textarea><select id=x>`)
      expect(found.filter(({ attrs }) => attrs[0]?.value === 'x')).toHaveLength(opens ? 1 : 0)
    }
  })

  it('still drops the select whole with rawHtml off', () => {
    expect(read('<select><a href="/u">t</a></select>', false)).toBe('\n')
  })
})
