import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { simpleGfmProse } from '../src/simple-gfm-prose.ts'

it.each([
  '- a\n- b\n\n- c\n- d\n',
  '- a\n- b\n\n[id]: https://x.y\n\n- c\n- d\n',
  '### User\n\n```js\na\u0000b\n```\n',
  '### User\n\n```js\na\uD800b\n```\n',
  '### User\n\n```js\na\uDC00b\n```\n',
])('uses the full route for ambiguous lists and unsupported fence characters', input => {
  expect(simpleGfmProse(input)).toBeUndefined()
  const imported = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(imported.source).toBe(full.source)
  expect(imported.tree.children).toEqual(full.tree.children)
})

it('imports safe punctuation in GFM code spans through the direct prose path', () => {
  const input = '### User\n\nalpha beta, see `fn_0()` and *note* this.\n'
  const direct = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(direct.source).toBe('=== User\n\nalpha beta, see `fn_0()` and /note/ this.\n')
  expect(direct.source).toBe(full.source)
  expect(direct.tree.children).toEqual(full.tree.children)
})

it('imports safe GFM chat blocks without changing the full route output', () => {
  const input = '### User\n\nalpha beta, see `fn_0()` and *note* this.\n\n'
    + '```js\nconst x0 = compute(0)\nconsole.log(x0)\n```\n\n'
    + '- step one alpha beta gamma\n- step two\n- step three\n'
  const direct = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(direct.source).toBe(full.source)
  expect(direct.tree.children).toEqual(full.tree.children)
  expect(direct.diagnostics.map(({ code, sourceLine }) => ({ code, sourceLine }))).toEqual(
    full.diagnostics.map(({ code, sourceLine }) => ({ code, sourceLine })))
})

it('keeps 1,000 safe chat variants equal to the full GFM route', () => {
  for (let at = 0; at < 1000; at++) {
    const role = at % 2 === 0 ? 'User' : 'Assistant'
    const prose = `alpha beta ${at}, see \`fn_${at}()\` and *note* this.`
    const fence = at % 3 === 0 ? `\n\n\`\`\`js\nconst x${at} = compute(${at})\nconsole.log(x${at})\n\`\`\`` : ''
    const list = at % 4 === 1 ? '\n\n- step one alpha beta gamma\n- step two\n- step three' : ''
    const input = `### ${role}\n\n${prose}${fence}${list}\n`
    const direct = importDocument(input, { from: 'gfm' })
    const full = importDocument(input, { from: 'gfm', constructs: false })
    expect(direct.source, `source variant ${at}`).toBe(full.source)
    expect(direct.tree.children, `tree variant ${at}`).toEqual(full.tree.children)
    expect(direct.diagnostics.map(({ code, sourceLine }) => ({ code, sourceLine })), `diagnostics variant ${at}`).toEqual(
      full.diagnostics.map(({ code, sourceLine }) => ({ code, sourceLine })))
  }
})
