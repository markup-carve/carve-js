// C2-W-016, C2-W-117: a first line of one CR loses only its own value, and each later CR at a line end its own.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

const FIRST = 'field-unspellable /children/0/children/0/value'
const THIRD = 'field-unspellable /children/0/children/2/value'
const QUOTED = 'field-unspellable /children/0/children/0/children/0/value'
const MARKER = 'structure-unspellable /children/0/children/0/children/0/children/0'
const ITEM = 'field-unspellable /children/0/children/1/children/0/children/0/value'

const CASES: [string, string, string[]][] = [
  ['\r\r\n\r', '\r\n\r\n', [FIRST, THIRD]],
  ['\r\r\n\r\r\n\r', '\r\n\r\n\r\n', [FIRST, THIRD, 'field-unspellable /children/0/children/4/value']],
  ['\r\r\na\nb', '\r\na\nb\n', [FIRST]],
  ['\r\r\na\nb\nc', '\r\na\nb\nc\n', [FIRST]],
  ['\r\r\n\r\r\na\nb', '\r\n\r\na\nb\n', [FIRST, THIRD]],
  ['\r\r\na\r\r\nb', '\r\na\r\nb\n', [FIRST, THIRD]],
  ['\r\r\n!x\nb', '\r\n!x\nb\n', [FIRST]],
  ['\r\r\n- a\nb', '\r\n\\- a\nb\n', [FIRST]],
  ['> \r\r\n> a\n> b', '> \r\n> a\n> b\n', [QUOTED]],
  ['> \r\r\n>\n> z', '> \r\n>\n> z\n', [QUOTED]],
  ['> \r\r\n>\n> z\r', '> \r\n>\n> z\r\n', [QUOTED, 'field-unspellable /children/0/children/1/children/0/value']],
  ['> \r\r\n>\n> !hello', '> \r\n>\n> !hello\n', [QUOTED]],
  ['- \r\r\n-\n- z\r', '- \r\n  -\n- z\r\n', [MARKER, ITEM]],
  ['- [ ] \r\r\n  z', '- [ ] \r\n  z\n', ['field-unspellable /children/0/children/0/task', 'field-unspellable /children/0/children/0/children/0/children/0/value']],
  ['\r\r\n\\---\\-\n*x* /y/', '\r\n\\---\\-\n*x* /y/\n', [FIRST]],
  ['\r\r\n\r\r\n\\*x*', '\r\n\r\n\\*x*\n', [FIRST, THIRD]],
  ['\r\r\n^ ^[\\][^[{,]][]\r', '\r\n\\^ ^[\\][^[{,]][]\r\n', [FIRST, 'field-unspellable /children/0/children/4/value']],
  ['\r\r\na\r\r\n\\{#a}*x*\nb', '\r\na\r\n\\{#a}*x*\nb\n', [FIRST, THIRD]],
  ['\r\r\n> x\n> x', '\r\n\\> x\n\\> x\n', [FIRST]],
  ['\r\r\n\\---->\na', '\r\n\\---->\na\n', [FIRST]],
  ['\\---->\na\r', '\\---->\na\r\n', ['field-unspellable /children/0/children/3/value']],
  ['> \r\r\n> *a*\n> \\---->', '> \r\n> *a*\n> \\---->\n', [QUOTED]],
  ['\r\r\n\r\r\n{.a}\n^ a\r', '\r\n\r\n\\{.a}\n\\^ a\r\n', [FIRST, THIRD, 'field-unspellable /children/0/children/6/value']],
  ['- \r\r\n- z\r', '- \r\n- z\r\n', [MARKER, ITEM]],
  ['\r\r\n\\---->\n*x\r\r\ny*', '\r\n\\---->\n*x\r\ny*\n', [FIRST, 'field-unspellable /children/0/children/5/children/0/value']],
  ['\r\r\n\\---->\n*x*\r\r\nx', '\r\n\\---->\n*x*\r\nx\n', [FIRST, 'field-unspellable /children/0/children/6/value']],
  ['\r\r\n\\---->\n*x*\r\r\n\r\r\nx', '\r\n\\---->\n*x*\r\n\r\nx\n', [FIRST, 'field-unspellable /children/0/children/6/value', 'field-unspellable /children/0/children/8/value']],
  ['\r\r\n\\---->\n*x %% c\r\r\ny*', '\r\n\\---->\n*x %% c\r\ny*\n', [FIRST, 'field-unspellable /children/0/children/5/children/1/value']],
  ['\r\r\n\\---->\n:foo[x\r\r\ny]', '\r\n\\---->\n:foo[x\r\ny]\n', [FIRST, 'field-unspellable /children/0/children/5/children/0/value']],
  ['a\n{*\r\r\ny*}', 'a\n{*\r\ny*}\n', ['field-unspellable /children/0/children/2/children/0/value']],
  ['> x\n^ ^[\\][^[{,]][]\r', '> x\n^ ^[\\][^[{,]][]\r\n', ['field-unspellable /children/0/caption/children/0/children/2/value']],
  ['> x\r\r\n^ \\---->\r', '> x\r\n^ \\---->\r\n', [QUOTED, 'field-unspellable /children/0/caption/children/0/children/2/value']],
  ['![x](i)\n^ \\---->\r', '![x](i)\n^ \\---->\r\n', ['field-unspellable /children/0/caption/children/0/children/2/value']],
  ['{{ a.txt @code }}\n^ \\---->\r', '{{ a.txt @code }}\n^ \\---->\r\n', ['field-unspellable /children/0/caption/children/0/children/2/value']],
  ['*x\r\r\n\r\r\ny*', '*x\r\n\r\ny*\n', ['structure-unspellable ']],
]

describe('a line that holds one CR', () => {
  it.each(CASES)('reports each lost value of %j once', (source, expected, losses) => {
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(expected)
    expect(result.diagnostics.filter((entry) => entry.channel === 'render-loss')
      .map((entry) => `${entry.code} ${entry.path}`)).toEqual(losses)
  })

  it('reports nothing inside an expanded include', () => {
    const tree = parse('- \r\r\n- {{ a.crv }}', { includes: { resolver: () => ({ id: 'a.crv', text: 'z\r' }) } })
    expect(writeWithDiagnostics(tree).diagnostics.map((entry) => entry.path)).toEqual([
      '/children/0/children/0', '/children/0/children/0/children/0/children/0'])
  })

  it('keeps the loss of a soft break beside a line that keeps text', () => {
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph',
      children: [{ type: 'soft_break' }, { type: 'text', value: 'x\r' }, { type: 'soft_break' }] }] }
    expect(writeWithDiagnostics(tree).diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'structure-unspellable /children/0/children/0', 'field-unspellable /children/0/children/1/value',
      'structure-unspellable /children/0/children/2'])
  })

  it('keeps the loss of a soft break above a line of one CR', () => {
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph',
      children: [{ type: 'soft_break' }, { type: 'text', value: '\r' }] }] }
    expect(writeWithDiagnostics(tree).diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'structure-unspellable /children/0/children/0', 'field-unspellable /children/0/children/1/value'])
  })
})
