import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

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

  it('still drops the select whole with rawHtml off', () => {
    expect(read('<select><a href="/u">t</a></select>', false)).toBe('\n')
  })
})
