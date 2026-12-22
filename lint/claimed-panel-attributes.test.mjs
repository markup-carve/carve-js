import { expect, it } from 'vitest'
import { mermaid } from '../public/extensions.ts'
import { lint } from './lint.ts'

it('keeps the attribute line of a claimed fence when projecting its caption', () => {
  for (const caption of ['', '\n  ^ cap']) {
    const source = '- x\n\n    {.x}\n  ```mermaid\n  graph\n  ```' + caption
    const rules = { 'list-item-block-overindented': 'on' }
    const warnings = lint(source, { extensions: mermaid().extensions, rules })
    expect(warnings).toEqual(lint(source, { rules }))
    expect(warnings).toMatchObject([{ code: 'list-item-block-overindented', range: { startOffset: 9, endOffset: 13 } }])
  }
})
