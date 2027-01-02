import { describe, expect, it } from 'vitest'
import { CarveRenderError, type Diagnostic, parse, render, renderDiff, type RenderOptions, renderWithDiagnostics } from '../src/index.ts'
import { writeDocument } from '../public/index.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

const fail = (): never => { throw new Error('no') }
const base = { version: '1.0', props: {}, slots: {} }
const extensions: Record<string, ExtensionDefinition> = {
  unchanged: { ...base, name: 'org.example.a', documentTransform: { transform: (view) => view } },
  'failing document': { ...base, name: 'org.example.b', documentTransform: { transform: fail } },
  'failing claim': { ...base, name: 'org.example.c', matcher: { form: 'div', name: 'sku' }, transform: fail },
}

/** The extension, the source, the cap and the number of losses. */
const LOSSES: [string, string, number, number][] = [
  ['unchanged', '[x](javascript:x)', 0, 1],
  ['unchanged', '[x](javascript:x) [y](javascript:y)', 1, 2],
  ['failing document', 'x', 100, 1],
  ['failing document', 'x', 0, 1],
  ['failing document', '[x](javascript:x)', 1, 2],
  ['failing claim', '::: sku\nx\n:::', 100, 1],
  ['failing claim', '::: sku\nx\n:::', 0, 1],
]

function refusal(run: () => string): readonly Diagnostic[] {
  try { run() } catch (error) {
    if (error instanceof CarveRenderError) return error.diagnostics
    throw error
  }
  throw new Error('The render was not refused')
}

describe('strictLosses with extensions', () => {
  it.each(LOSSES)('%s, %j under a cap of %i is refused', (name, source, maxLosses, losses) => {
    const options: RenderOptions = { extensions: [extensions[name]!], strictLosses: true, maxLosses }
    const result = renderWithDiagnostics(source, options)
    expect(result.html).toBe('')
    expect(result.diagnostics.map((entry) => entry.severity)).toEqual(Array(Math.min(maxLosses, losses)).fill('error'))
    expect(result.suppressedDiagnostics).toBe(losses - result.diagnostics.length)
    const codes = result.diagnostics.map((entry) => [entry.severity, entry.code])
    expect(refusal(() => render(source, options)).map((entry) => [entry.severity, entry.code])).toEqual(codes)
    if (name !== 'failing claim') {
      expect(refusal(() => render(parse(source), options)).map((entry) => [entry.severity, entry.code])).toEqual(codes)
    }
  })

  it.each(LOSSES)('%s, %j under a cap of %i is written when its losses are allowed', (name, source, maxLosses) => {
    const options: RenderOptions = { extensions: [extensions[name]!], strictLosses: true, maxLosses,
      allowLosses: ['extension-transform-failed', 'destination-denied'] }
    const result = renderWithDiagnostics(source, options)
    expect(result.html).not.toBe('')
    expect(result).toMatchObject({ diagnostics: [], suppressedDiagnostics: 0 })
    expect(render(source, options)).toBe(result.html)
  })

  it('hands the callbacks of a render without losses the same nodes', () => {
    const options: RenderOptions = { extensions: [extensions['failing claim']!],
      codeBlockRenderer: (code) => `<pre>${JSON.stringify(code)}</pre>` }
    const source = '```js\nx\n```\n'
    expect(render(source, { ...options, strictLosses: true })).toBe(render(source, options))
  })
})

describe('strictLosses without extensions', () => {
  const tree = parse('= A\n\n= B')
  const options = (maxLosses: number): RenderOptions => ({ profile: 'minimal', strictLosses: true, maxLosses })

  it.each([0, 1, 2])('a cap of %i holds for the error of render', (maxLosses) => {
    const errors = Array(maxLosses).fill('error')
    expect(refusal(() => render(tree, options(maxLosses))).map((entry) => entry.severity)).toEqual(errors)
    expect(refusal(() => render('= A\n\n= B', options(maxLosses)))).toHaveLength(maxLosses)
  })

  it.each([0, 1, 2])('a cap of %i does not let the HTML writer pass', (maxLosses) => {
    expect(refusal(() => writeDocument('html', tree, options(maxLosses)).output)).toHaveLength(maxLosses)
  })

  it('the HTML writer checks the cap it is given', () => {
    expect(() => writeDocument('html', parse('abc'), { strictLosses: true, maxLosses: -1 })).toThrow('maxLosses')
  })

  it('renderDiff takes an allowed failure of a transform', () => {
    const failing: RenderOptions = { extensions: [extensions['failing document']!], strictLosses: true }
    const allowed: RenderOptions = { ...failing, allowLosses: ['extension-transform-failed'] }
    expect(renderDiff(tree, tree, allowed)).toBe(render(tree, allowed))
    expect(refusal(() => renderDiff(tree, tree, failing))).toHaveLength(1)
    expect(refusal(() => renderDiff(tree, tree, { ...failing, maxLosses: 0 }))).toHaveLength(0)
  })
})
