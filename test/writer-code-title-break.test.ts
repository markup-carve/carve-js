// C2-W-040: the title of a code fence has no spelling for a line break, so it is left out and reported.
import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })

function write(title: Inline[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'code_block', syntax: 'php', title, value: 'a\n' }] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

it('leaves out a code title that holds a break', () => {
  const breaks: Inline[][] = [
    [text('x'), { type: 'hard_break' }], [text('x'), { type: 'soft_break' }, text('y')],
    [{ type: 'strong', children: [text('x'), { type: 'hard_break' }, text('y')] }], [text('x\ny')],
  ]
  for (const title of breaks) expect(write(title)).toEqual(['```php\na\n```\n', ['field-unspellable /children/0/title']])
})

it('keeps a title without one, and the text of a mark in it', () => {
  expect(write([text('x "y"')])).toEqual(['```php "x \\"y\\""\na\n```\n', []])
  expect(write([{ type: 'strong', children: [text('x')] }])).toEqual(['```php "x"\na\n```\n', ['field-unspellable /children/0/title']])
})
