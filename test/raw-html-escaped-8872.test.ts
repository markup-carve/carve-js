// C2-H-052: a render tells its caller about escaped raw HTML only where that stands in the output (carve#8872).
import { expect, it } from 'vitest'
import { renderWithSettings } from '../src/api.ts'
import { readOptions, type RenderOptions } from '../src/options.ts'
import { box } from './extension-reference-fixture.ts'

const failed: RenderOptions = { extensions: [box(true)], renderers: { 'test.box': { version: '1', render: () => { throw new Error('test') } } } }

function escaped(source: string, options: RenderOptions = {}): [told: boolean, inOutput: boolean] {
  let told = false
  const { html } = renderWithSettings(source, { ...readOptions(options, 'render'), onRawEscaped: () => { told = true } })
  return [told, html.includes('&lt;b&gt;')]
}

it.each(['`<b>`{=html}', '``` =html\n<b>\n```', 'a[^n]\n\n[^n]: `<b>`{=html}', '- `<b>`{=html}\n- b'])('tells about %s', (source) => {
  expect(escaped(source)).toEqual([true, true])
  expect(escaped(source, { rawHtml: true })).toEqual([false, false])
})

it.each(['`<b>`', '```html\n<b>\n```', '&lt;b> <b>'])('says nothing about %s', (source) => {
  expect(escaped(source)).toEqual([false, true])
})

it('says nothing about a note that a failed renderer takes out of the output', () => {
  expect(escaped(':box[[^b]] see[^c]\n\n[^b]: `<b>`{=html}\n\n[^c]: :box[[^b]]', failed)).toEqual([false, false])
  expect(escaped(':box[[^b]] see[^c]\n\n[^b]: x\n\n[^c]: `<b>`{=html} :box[[^b]]', failed)).toEqual([true, true])
  expect(escaped(':box[[^b]] see[^c]\n\n[^b]: `<b>`{=html}\n\n[^c]: [^b] :box[[^b]]', failed)).toEqual([true, true])
})
