// Braced comments behind a line comment in a mark, for the everyday and the stress run.
import type { DocumentNode } from '../../src/ast.ts'
import { parse, writeWithDiagnostics } from '../../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children: unknown[], more: Fields = {}): Fields => ({ type, children, ...more })
const text = (value: string): Fields => ({ type: 'text', value })
const line = { type: 'comment', form: 'line', value: 'm' }
const soft = { type: 'soft_break' }
const code = { type: 'code', value: 'p\nq' }

export const fewParts: readonly unknown[] = [text('p\nq'), line]
export const allParts: readonly unknown[] = [text('a'), ...fewParts, soft, code, { type: 'comment', form: 'braced', value: 'k' }]

/** The sources whose report of the last braced comment does not match what the source reads back as. */
export function misreportedComments(parts: readonly unknown[]): string[] {
  const contents = parts.flatMap((one) => [[one], ...parts.flatMap((two) => [[one, two], [one, two, line], [one, two, soft]])])
  const marks = [(inner: unknown[]): Fields => node('strong', inner), (inner: unknown[]): Fields => node('link', inner, { href: '/u' }),
    (inner: unknown[]): Fields => node('span', [node('strong', inner)], { attrs: { classes: ['s'] } })]
  return marks.flatMap((mark) => contents.flatMap((content) => [[], [line], [line, text('x')]].flatMap((front) =>
    [[], [text('y')]].flatMap((between) => {
      const inner = [...front, mark(content), ...between, { type: 'comment', form: 'braced', value: 'last' }, soft, text('z')]
      const children = [node('paragraph', [text('a\n\nb '), node('strong', inner)])]
      const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
      const { source, diagnostics } = writeWithDiagnostics(document)
      const at = `/children/0/children/1/children/${inner.length - 3}`
      const isKept = JSON.stringify(parse(source)).includes('"last"')
      const isReported = diagnostics.some(({ code: reported, path }) => reported === 'structure-unspellable' && path === at)
      return isKept === isReported ? [source] : []
    }))))
}
