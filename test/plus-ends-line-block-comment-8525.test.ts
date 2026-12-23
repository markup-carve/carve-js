// C2-B-256 with C2-B-123 and C2-B-029: a plus ends a comment block in a line block whose opener stands left of the
// item's content column (carve#8525).
import { describe, expect, it } from 'vitest'
import { encodeTree, parse, parseWithDiagnostics, render } from '../src/index.ts'
import { plusFree } from '../src/plus-free.ts'

const DROPPED = new Set(['pos', 'segments', 'srcByteLength'])
const tree = (source: string): unknown =>
  JSON.parse(encodeTree(parse(source)), (key, value: unknown) => DROPPED.has(key) ? undefined : value)

const SOURCE = '- ::: |\n %%%\n+\nx\n  :::\n'

describe('a plus below a comment block in a line block', () => {
  it('ends the comment', () => {
    expect(render(SOURCE)).toBe('<ul>\n  <li>\n    <div class="line-block">\n      <p>x</p>\n    </div>\n  </li>\n</ul>')
  })

  it('is named by the finding on the comment', () => {
    expect(parseWithDiagnostics(SOURCE).diagnostics).toMatchObject([{
      code: 'unclosed-comment-fence', range: { startOffset: 9, endOffset: 12 },
      message: 'The %%% comment fence opened here has no closing fence; a continuation marker on line 3 ends it. '
        + 'Add a closing %%% where the comment should stop.',
    }])
  })

  it.each([
    SOURCE,
    '- ::: |\n %%% t\n b\n\n+\nx\n  :::\n',
    '- ::: |\n  a\n\n %%%\n b\n+\nx\n  :::\n',
    '- ::: |\n %%%%\n %%%\n+\nx\n %%%\n+\ny\n  :::\n',
    '- ::: |\n  %%%\n+\nx\n  :::\n',
    '- ::: |\n  a\n %%%\n b\n+\nx\n  :::\n',
    '- - ::: |\n   %%%\n+\nx\n    :::\n',
  ])('reads %j as its plus-free form', (source) => {
    expect(tree(source)).toEqual(tree(plusFree(source)))
  })

  it('writes the closer of the comment in the plus-free form', () => {
    expect(plusFree(SOURCE)).toBe('- ::: |\n %%%\n  %%%\n\n  x\n    :::\n')
  })
})
