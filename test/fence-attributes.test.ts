import { expect, it } from 'vitest'
import { format, parseWithDiagnostics, render } from '../src/index.ts'

it('C2-B-255: opener attributes act like a final attribute line in every container', () => {
  const sources: string[] = []
  const canonical: string[] = []
  function append(prefix: string, head: string, meta: string): void {
    const continuation = prefix === '- ' ? '  ' : prefix
    for (const gap of ['', ' ']) {
      for (const attrs of ['{.x}', '{#new}', '{k=v}{.x}', '{:de}', '{title="a } b"}']) {
        const start = prefix + '{#old .first k=old}\n' + continuation
        const body = '\n' + continuation + 'x\n' + continuation + head.slice(0, 3) + '\n'
        sources.push(start + head + meta + gap + attrs + body)
        canonical.push(start + attrs + '\n' + continuation + head + meta + body)
      }
    }
  }
  for (const prefix of ['', '> ', '> > ', '- ', '  ']) {
    for (const head of ['::: note', '::: toc', '::: card', '```js', '```']) {
      for (const meta of ['', ' "Title"', ' [group]', ' "T{x}" [a{b}]']) {
        append(prefix, head, meta)
      }
    }
  }
  expect(sources).toHaveLength(1000)
  for (let i = 0; i < sources.length; i++) {
    const input = sources[i]!
    const above = canonical[i]!
    expect(render(input), input).toBe(render(above))
    expect(format(input), input).toBe(format(above))
    expect(parseWithDiagnostics(input).diagnostics, input).toEqual([])
  }
}, 120000)

it('retains the declared CSV header count and merges repeated keys before counting', () => {
  for (const attr of ['header-rows=1', 'Header-Rows=2']) {
    const input = '{header-rows=0}\n```csv {table ' + attr + '}\na,b\nc,d\n```'
    const above = '{header-rows=0}\n{table ' + attr + '}\n```csv\na,b\nc,d\n```'
    expect(format(input)).toBe(format(above))
    expect(render(input)).toBe(render(above))
    expect(render(input)).toContain('<thead>')
  }
})
