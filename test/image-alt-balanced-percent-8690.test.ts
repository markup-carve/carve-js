// carve#8690: C2-W-097 alone decides which brackets of an alt text take a backslash; a balanced pair stays bare with `%%`.
import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

describe('carve#8690: brackets of an alt text with percent signs', () => {
  it.each([
    ['![[^ %%]]()\n', '![[^ %%]]()\n'],
    ['^[![[^ %%][^]()\n', '^[![[^ %%]\\[^]()\n'],
    ['^[![[^]()\n', '^[![\\[^]()\n'],
    ['^[![[][[^ %%]\n![[^] %%](u)\n![[^] %%](u)\n', '^[![[]\\[[^ %%]\n!\\[[^\\] %%](u)\n!\\[\\[^\\] %%](u)\n'],
  ])('C2-W-097: %j', (source, expected) => {
    const first = formatWithDiagnostics(source)
    expect(first.source).toBe(expected)
    expect(formatWithDiagnostics(first.source).source).toBe(expected)
  })
})
