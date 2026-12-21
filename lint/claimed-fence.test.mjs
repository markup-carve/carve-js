import { expect, it } from 'vitest'
import { mermaid, mathBlock } from '../public/extensions.ts'
import { parseWithDiagnostics } from '../src/api.ts'
import { lint } from './lint.ts'

it('locates unclosed code on the extension that claimed it (#6682)', () => {
  for (const [language, bundle] of [['mermaid', mermaid()], ['math', mathBlock()]]) {
    const source = '```' + language
    const options = { extensions: bundle.extensions }
    const expected = [{ code: 'unclosed-code-fence', path: '/children/0', range: { startOffset: 0, endOffset: source.length } }]
    expect(parseWithDiagnostics(source, options).diagnostics).toMatchObject(expected)
    expect(lint(source, options)).toMatchObject(expected)
  }
})
