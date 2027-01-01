import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, renderDiff } from '../src/index.ts'

/** A chain of `length` included files, each with a container open 40 deep around its text and the next file. */
function chain(length: number, mark: string, open: string, step: string): DocumentNode {
  const files = Array.from({ length }, (_, at) => `${open.repeat(40)}lead ${at} <carve-deferred-0/>${mark}\n${step.repeat(40).trimEnd()}\n`
    + `${step.repeat(40)}${at < length - 1 ? `{{ l${at + 1}.crv }}` : '```\n' + step.repeat(40) + '<carve-deferred-0/>\n' + step.repeat(40) + '```'}\n`)
  return parse(files[0]!, { includes: { file: 'main.crv',
    resolver: ({ path }) => ({ id: path, text: files[Number(path.slice(1, -4))]! }) } })
}

const SHAPES = [
  ['quotes', '> ', '> ', '908e1887c43b14fa', '908e1887c43b14fa'],
  ['lists', '- ', '  ', 'e2b2d61408674701', 'ba42e5c11e6f16cb'],
  ['ordered lists', '1. ', '   ', 'e1864085266660c6', '394c149c26d8a8ba'],
] as const

describe('renderDiff of a chain of deeply nested includes edited at every level', () => {
  it.each(SHAPES)('splits the lines of %s a few times, whatever their depth', (_, open, step) => {
    const old = chain(8, '', open, step)
    const next = chain(8, ' edited', open, step)
    const split = String.prototype.split as (this: string, ...args: unknown[]) => string[]
    let read = 0
    const spy = vi.spyOn(String.prototype, 'split').mockImplementation(function (this: string, ...args: unknown[]) {
      read += this.length
      return split.apply(this, args)
    })
    let html: string
    try { html = renderDiff(old, next) } finally { spy.mockRestore() }
    expect(read / html.length).toBeLessThan(10)
  })

  it.each(SHAPES)('writes %s byte for byte as level by level', (_, open, step, plain, traces) => {
    const old = chain(3, '', open, step)
    const next = chain(3, ' edited', open, step)
    const hash = (html: string): string => createHash('sha256').update(html).digest('hex').slice(0, 16)
    expect(hash(renderDiff(old, next))).toBe(plain)
    expect(hash(renderDiff(old, next, { roundtrip: true }))).toBe(traces)
  })

  it('keeps raw HTML that looks like the line of a deferred body', () => {
    const diff = (text: string): string => `> > a${text}\n> >\n> > \`\`\` =html\n> > <carve-deferred-0/>\n> > </div>\n> > \`\`\`\n`
    const html = renderDiff(parse(diff('')), parse(diff(' b')), { rawHtml: true })
    expect(html.split('<carve-deferred-0/>')).toHaveLength(2)
    expect(html).toContain('<ins class="carve-diff">')
  })
})
