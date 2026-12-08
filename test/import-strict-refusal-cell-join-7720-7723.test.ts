import { describe, expect, it } from 'vitest'
import { importDocument as importAny } from '../public/formats.ts'
import { importDocument } from '../public/import.ts'
import { flattenCellBreaks } from '../import/src/html.ts'
import { CarveRenderError, type Inline, type Node } from '../src/index.ts'
import { type RenderLossCode } from '../src/option-tables.ts'

function refusal(run: () => unknown): unknown {
  try { run() } catch (error) { return error }
  return undefined
}

describe('carve#7720: a strict import with an unallowed loss refuses (C2-T-006, C2-M-082)', () => {
  const lossy = '<p onclick="x()">a</p>'

  it('throws CarveRenderError with the losses as errors and returns no result', () => {
    const error = refusal(() => importDocument(lossy, { from: 'html', strictLosses: true }))
    expect(error).toBeInstanceOf(CarveRenderError)
    expect((error as CarveRenderError).diagnostics.map(entry => [entry.code, entry.severity, entry.range]))
      .toEqual([['import-attribute-dropped', 'error', { startOffset: 0, endOffset: 22 }]])
  })

  it('still refuses when maxLosses keeps none of the losses (C2-H-205)', () => {
    expect(refusal(() => importDocument(lossy, { from: 'html', strictLosses: true, maxLosses: 0 })))
      .toBeInstanceOf(CarveRenderError)
  })

  it('returns the result when every loss is allowed (C2-H-204, CC-1260)', () => {
    const result = importDocument(lossy, { from: 'html', strictLosses: true, allowLosses: ['import-attribute-dropped'] })
    expect(result.source).toBe('a\n')
    expect(result.diagnostics).toEqual([])
  })

  it('returns a loss-free strict import unchanged', () => {
    expect(importDocument('<p>a</p>', { from: 'html', strictLosses: true }).source).toBe('a\n')
  })

  it('refuses through the /import entry for HTML and BBCode (C2-T-079)', () => {
    expect(refusal(() => importAny(lossy, { from: 'html', strictLosses: true }))).toBeInstanceOf(CarveRenderError)
    expect(refusal(() => importAny('[img]https://e.com/a.png[/img]', { from: 'bbcode', strictLosses: true })))
      .toBeInstanceOf(CarveRenderError)
  })

  // Variant sweep: the strict call refuses exactly when the lenient call keeps or counts a loss.
  const fragments = ['<p>a</p>', '<p onclick="x()">a</p>', '<p><img src="x"></p>', '<p><img data-src="x.png" alt="A"></p>',
    '<p><a href="javascript:x">t</a></p>', '<p><blink>b</blink></p>', '<h1 title="t">h</h1>', '<p><img src="i" alt="x"></p>',
    '<ul><li style="color:red">i</li></ul>', '<table><tr><td>a\nb</td></tr></table>']
  const allowSets: RenderLossCode[][] = [[], ['import-attribute-dropped'], ['image-alt-unknown', 'image-src-unknown'],
    ['import-destination-denied', 'import-element-dropped', 'import-whitespace-normalized']]
  const inputs: string[] = []
  for (const first of fragments) for (const second of fragments) inputs.push(first + second)
  const cases = inputs.flatMap(html => allowSets.flatMap(allowLosses => [100, 1, 0].map(maxLosses => ({ html, allowLosses, maxLosses }))))

  it(`agrees with the lenient import on ${cases.length} variants`, () => {
    expect(cases.length).toBeGreaterThanOrEqual(1000)
    const disagreements = cases.filter(({ html, allowLosses, maxLosses }) => {
      const lenient = importDocument(html, { from: 'html', allowLosses, maxLosses })
      const kept = lenient.diagnostics.filter(entry => entry.channel === 'render-loss')
      const lost = kept.length + (lenient.suppressedDiagnostics ?? 0) > 0
      const error = refusal(() => importDocument(html, { from: 'html', allowLosses, maxLosses, strictLosses: true }))
      if (!lost) return error !== undefined
      return !(error instanceof CarveRenderError) ||
        JSON.stringify(error.diagnostics) !== JSON.stringify(kept.map(entry => ({ ...entry, severity: 'error' })))
    })
    expect(disagreements).toEqual([])
  })

  it('leaves the formats outside the specification returning a result (C2-T-003)', () => {
    const result = importAny('[a](javascript:x)', { from: 'gfm', strictLosses: true })
    expect(result.diagnostics.filter(entry => entry.channel === 'render-loss').every(entry => entry.severity === 'error')).toBe(true)
  })
})

function textRuns(node: Node | Inline): string[] {
  const found: string[] = []
  const pending: unknown[] = [node]
  while (pending.length > 0) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object') continue
    const children: unknown = Reflect.get(value, 'children')
    if (Array.isArray(children)) {
      const list: unknown[] = children
      for (let index = 1; index < list.length; index++) {
        const [left, right] = [list[index - 1] as { type?: string }, list[index] as { type?: string }]
        if (left.type === 'text' && right.type === 'text') found.push(`${JSON.stringify(left)}+${JSON.stringify(right)}`)
      }
      pending.push(...list)
    }
  }
  return found
}

describe('carve#7723: the space a cell break becomes joins its text at every depth (C2-M-015)', () => {
  it.each([
    ['<table><tr><td><b>a\nb</b></td></tr></table>', '| *a b* |\n'],
    ['<table><tr><td><a href="http://x.y">a\nb</a></td></tr></table>', '| [a b](http://x.y) |\n'],
    ['<table><tr><td>a<br title="x">b<em>c<br class="z">d</em></td></tr></table>', '| a b{/c d/} |\n'],
    ['<table><tr><td><del>\nx</del></td></tr></table>', '| {- x-} |\n'],
  ])('joins %j', (html, source) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe(source)
    expect(textRuns(result.tree)).toEqual([])
  })

  it('joins a cell with more inlines than a call takes arguments', () => {
    const many: Inline[] = Array.from({ length: 140_000 }, () => ({ type: 'strong', children: [{ type: 'text', value: 'x' }] }))
    const children: Inline[] = [{ type: 'text', value: 'a' }, { type: 'soft_break' }, { type: 'text', value: 'b' }, ...many]
    expect(flattenCellBreaks(children)).toBe(true)
    expect(children.length).toBe(140_001)
    expect(children[0]).toEqual({ type: 'text', value: 'a b' })
  })

  it('joins nested BBCode cell text too', () => {
    const result = importAny('[table][tr][td][b]x\ny[/b][/td][/tr][/table]', { from: 'bbcode' })
    expect(textRuns(result.tree)).toEqual([])
  })

  // Variant sweep: wrappers, depth, break kinds and text positions around the break.
  const wrappers = ['b', 'i', 'em', 'strong', 'del', 'ins', 'mark', 'sub', 'sup', 'code', 'a href="http://x.y"', 'span']
  const breaks = ['\n', '<br>', '<br class="z">', ' \n ']
  const texts: Array<[string, string]> = [['a', 'b'], ['', 'b'], ['a', ''], ['a ', ' b']]
  const variants: string[] = []
  for (const outer of wrappers) for (const inner of ['', ...wrappers.slice(0, 4)]) for (const br of breaks) for (const [left, right] of texts) {
    const close = (tag: string): string => `</${tag.split(' ')[0]}>`
    const body = `${left}${br}${right}`
    const nested = inner === '' ? body : `x<${inner}>${body}${close(inner)}y`
    variants.push(`<table><tr><td><${outer}>${nested}${close(outer)}</td></tr></table>`)
  }

  it(`leaves no adjacent text nodes in ${variants.length} cell variants`, () => {
    expect(variants.length).toBeGreaterThanOrEqual(960)
    const failures = variants.filter(html => textRuns(importDocument(html, { from: 'html' }).tree).length > 0)
    expect(failures).toEqual([])
  })
})
