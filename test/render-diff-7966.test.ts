import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../src/index.ts'

const diff = (before: string, after: string): string =>
  renderDiff(parse(before, { positions: false }), parse(after, { positions: false }))

/** One side of a diff: the other side's markers dropped, this side's unwrapped and block bodies outdented. */
function side(html: string, keep: 'ins' | 'del'): string {
  const drop = keep === 'ins' ? 'del' : 'ins'
  return html
    .replace(new RegExp(`^( *)<${drop} class="carve-diff">\\n[\\s\\S]*?\\n\\1</${drop}>\\n?`, 'gm'), '')
    .replace(new RegExp(`^( *)<${keep} class="carve-diff">\\n([\\s\\S]*?)\\n\\1</${keep}>`, 'gm'),
      (_whole, indent: string, body: string) => body.split('\n')
        .map((line) => line.startsWith(`${indent}  `) ? indent + line.slice(indent.length + 2) : line).join('\n'))
    .replace(new RegExp(`<${drop} class="carve-diff">[\\s\\S]*?</${drop}>`, 'g'), '')
    .replace(new RegExp(`<${keep} class="carve-diff">([\\s\\S]*?)</${keep}>`, 'g'), '$1')
}

const plain = (html: string): string => html.replace(/ (?:id|value)="[^"]*"| class="task-list"/g, '')

const bodies = [['new'], ['```\nx\n```'], ['new', '```\nx\n```'], ['new', '- a\n- b'], ['new', '> q'], ['```\nx\n```', 'tail']]
const markers = ['- ', '- [ ] ', '1. ']

function item(marker: string, body: readonly string[]): string {
  const pad = ' '.repeat(marker.length)
  return body.join('\n\n').split('\n').map((line, i) => i === 0 ? marker + line : line === '' ? '' : pad + line).join('\n')
}

function quoted(source: string): string {
  return source.split('\n').map((line) => line === '' ? '>' : `> ${line}`).join('\n')
}

interface Shape { name: string, short: string, long: string }

function shape(quote: boolean, marker: string, body: readonly string[], at: number): Shape {
  const others = marker === '1. ' ? ['1. one', '1. two'] : ['- one', '- two']
  const withItem = [...others]
  withItem.splice(at, 0, item(marker, body))
  const separator = body.length > 1 || body[0]!.includes('\n') ? '\n\n' : '\n'
  const join = (lines: readonly string[]): string => `${quote ? quoted(lines.join(separator)) : lines.join(separator)}\n`
  const name = `${quote ? 'quoted ' : ''}${JSON.stringify(item(marker, body))} at ${at}`
  return { name, short: join(others), long: join(withItem) }
}

const shapes = [false, true].flatMap((quote) => markers.flatMap((marker) => bodies.flatMap((body) =>
  [0, 1, 2].map((at) => shape(quote, marker, body, at)))))

describe('renderDiff marks a whole item holding blocks block by block (carve#7966)', () => {
  for (const { name, short, long } of shapes) {
    it(name, () => {
      expect(plain(side(diff(short, long), 'ins'))).toBe(plain(render(long)))
      expect(plain(side(diff(long, short), 'del'))).toBe(plain(render(long)))
    })
  }

  it('pairs an item holding one code block block by block', () => {
    expect(diff('- ```\n  x\n  ```\n', '- ```\n  y\n  ```\n')).toBe([
      '<ul>',
      '  <li>',
      '    <del class="carve-diff">',
      '      <pre><code>x',
      '</code></pre>',
      '    </del>',
      '    <ins class="carve-diff">',
      '      <pre><code>y',
      '</code></pre>',
      '    </ins>',
      '  </li>',
      '</ul>',
    ].join('\n'))
  })

  it('marks a deleted description holding blocks block by block', () => {
    const before = ':: t\n: d\n: e\n\n  ```\n  x\n  ```\n'
    expect(plain(side(diff(before, ':: t\n: d\n'), 'del'))).toBe(plain(render(before)))
  })
})
