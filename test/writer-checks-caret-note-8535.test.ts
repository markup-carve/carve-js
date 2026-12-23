import { describe, expect, it } from 'vitest'
import { checkWriter } from './support/writer-checks.ts'

describe('the reference procedure for caret links behind a text note (carve#8535)', () => {
  it.each([
    '^\\[] [\\^ b](u)', '^\\[a][\\^b](u)', '^\\[a][\\^b](u) \\[', '^\\[a][\\^b](u)\\[a](u)', '^[a\\][^](u)\\]\\]',
    '^[a\\][^[b]](u)', '^\\[a][\\^b]{.c}', '^[a\\]^[[^]\n\n[ ^]: u\n',
    '1. > ^[a\\]^[[^\n   > ](u)\n', '[^n]: > ^[a\\]^[[^\n  > ](u)\n\n[^n]\n',
    '- [ ] > ^[a\\]^[[^\n  > ](u)\n', ':: term\n: > ^[a\\]^[[^\n  > ](u)\n', '^[a\\]^[[^\\[ %% a\nb](u)\n',
    '^\\[a]\n\n[\\^][]\n', '::: |\n^[a\\]^[[^[] %%][]\n:::\n',
    '> ^[a\\]^[[^\n> ](u)\n', '- > ^[a\\]^[[^\n  > ](u)\n', '> ^[a\\]^[[^]\n>\n> [ ^]: u\n',
  ])('agrees with the writer on %j', (source) => {
    expect(checkWriter(source)).toBeNull()
  })
})
