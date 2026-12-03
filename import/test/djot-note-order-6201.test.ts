import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const around = (block: string): string => `b[^q]\n\n[^q]: two\n\n${block}a[^1]\n\np\n\n[^1]: one\n`

it.each(['# ', '## ', '{.x}\n# ', '# {% c %}', '# \n\n## '])('keeps a Djot note below the empty heading %j in place', heading => {
  for (const constructs of [false, true]) {
    const imported = importDocument(around(`${heading}\n\n`), { from: 'djot', constructs })
    expect(imported.source).toBe(around(''))
    expect(imported.diagnostics.map(entry => entry.code)).toContain('structure-unspellable')
  }
})

it.each(['[]{.x}', '[](u)', '[ ](u)', '*[]{.x}*'])('counts the Djot paragraph %j before a note', block => {
  expect(importDocument(around(`${block}\n\n`), { from: 'djot' }).source).toBe(around(`${block}\n\n`))
})

it.each(['{% c %}', '[]{}', '*{% c %}*', '$``', '[]{.critic-comment}', '[]{onclick=x}',
  '[]{data-carve-ref=x}'])('does not count the empty Djot paragraph %j before a note', block => {
  expect(importDocument(around(`${block}\n\n`), { from: 'djot' }).source).toBe(around(''))
})

it('counts a Djot paragraph of two comments, which keeps its space', () => {
  expect(importDocument(around('{% c %} {% d %}\n\n'), { from: 'djot' }).source).toBe(around('{%%}\n\n'))
})
