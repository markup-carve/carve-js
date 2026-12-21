import { expect, it } from 'vitest'
import { mermaid } from '../public/extensions.ts'
import { lint } from './lint.ts'

it('checks the inline content of the caption paragraph in either view (#6683)', () => {
  const source = '```mermaid\n```\n^ g *d'
  const options = { extensions: mermaid().extensions }
  const warning = { code: 'unclosed-inline-emphasis', range: { startOffset: 19, endOffset: 20 } }
  expect(lint(source, options)).toMatchObject([{ ...warning, path: '/children/0/fallback/0/caption/children/0' }])
  expect(lint(source)).toMatchObject([{ ...warning, path: '/children/0/caption/children/0' }])
  expect(lint(source + '*', options)).toEqual([])
})
