import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

const NOTE_REFERENCE = '`]`[^][]\\][b](u)[^][]'

describe('a caret label beside a text note (carve#8554)', () => {
  it.each([
    // The space and the CR at the line end have no spelling; the escapes are those of the line without them.
    ['^\\[a] [^]\\ \r', '^\\[a] \\[^]\u00a0\n', 2],
    [`^[a\\][\\]\\]${NOTE_REFERENCE}\\ \r`, `^[a\\][\\]\\]${NOTE_REFERENCE}\u00a0\n`, 2],
    ['a\\\\\\ \r', 'a\\\u00a0\n', 2],
    // The backslash of a hard break is a label; in a hard-break block the break is a bare line feed.
    ['^[a\\][\\^\\\n](u)', '^\\[a][\\^\\\n](u)\n', 0],
    ['^[a\\][\\^b](u)[\\^\\\n][x]', '^\\[a][\\^b](u)[\\^\\\n][x]\n', 0],
    ['::: \\\n^[a\\][^\n](u)\n:::\n', '::: \\\n^[a\\][^\n](u)\n:::\n', 0],
    ['{_a\\[_}^[c\\][^[x]][]\\]\\]', '{_a\\[_}^[c\\][^[x]][]\\]\\]\n', 0],
    ['^[a\\][\\^b](u)[\\^][x][^][]', '^[a\\][\\^b](u)[\\^][x][^][]\n', 0],
    ['^[\\]^[\\]\\[\\][\\^\\\n](u)*\\[^b\\]\\]*[^][]', '^[\\]^[\\]\\[\\][\\^\\\n](u)*\\[^b\\]\\]*[^][]\n', 0],
    ['^[\\][\\^b](u)^[\\[\\][\\^][x][^][]', '^\\[\\][\\^b](u)^[\\[\\][\\^][x][^][]\n', 0],
  ])('writes %j the same with and without its source', (source, expected, losses) => {
    for (const result of [formatWithDiagnostics(source), writeWithDiagnostics(parse(source))]) {
      expect(result.source).toBe(expected)
      expect(result.diagnostics).toHaveLength(losses)
    }
    expect(formatWithDiagnostics(expected).source).toBe(expected)
  })

  it('escapes many closers behind a second caret pair', () => {
    const source = `{_a\\[_}^[c\\][^[x]][]${'\\]'.repeat(6000)}`
    expect(writeWithDiagnostics(parse(source))).toMatchObject({ source: `${source}\n`, diagnostics: [] })
  })
})
