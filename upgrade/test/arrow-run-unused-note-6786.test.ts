// carve-js#6786: an arrow run that stands only in an unused footnote, which the HTML does not show.
import { describe, expect, it } from 'vitest'
import { respellHiddenRuns } from '../src/arrow-run-rescue.ts'
import { upgrade } from '../src/index.ts'

describe('U-450 in an unused footnote alone', () => {
  it.each([
    ['p\n\n[^n]: a <=> b\n', 'p\n\n[^n]: a ⇔ b\n', ['U-450:3']],
    ['p\r\n\r\n[^n]: a <=> b\r\n', 'p\r\n\r\n[^n]: a ⇔ b\r\n', ['U-450:3']],
    ['p\n\n[^n]: x\n\n  > - q <=> r\n', 'p\n\n[^n]: x\n\n  > - q ⇔ r\n', ['U-450:5']],
    ['p\n\n[^n]: [a <=> b][]\n\n[a <=> b]: /u\n', 'p\n\n[^n]: [a ⇔ b][a <=> b]\n\n[a <=> b]: /u\n', ['U-450:3']],
    // The rewrite of the item moves the footnote to the top.
    ['p\n\n- [^a]: a <=> b\n', '[^a]: a ⇔ b\n\np\n\n- {% %}\n', ['U-213:3', 'U-450:3']],
    // Beside a rewrite and beside a rescue of the shown text.
    ['{#i} x\n\n[^n]: a <=> b\n', '\\{#i} x\n\n[^n]: a ⇔ b\n', ['U-256:1', 'U-450:3']],
    ['p a <=> b\n\n[^n]: a <=> b\n', 'p a ⇔ b\n\n[^n]: a ⇔ b\n', ['U-450:1']],
    // The footnote reads differently from 0.1 for another reason, or no reference can show it.
    ['p\n\n[^n]: a <=> b {key="x <=> y"}\n', 'p\n\n[^n]: a <=> b {key="x <=> y"}\n', []],
    ['p\n\n[^n]: a\n\n[^n]: b <=> c\n', 'p\n\n[^n]: a\n\n[^n]: b <=> c\n', []],
  ])('upgrades %j', (source, output, records) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.changed).toBe(output !== source)
    expect(result.records.map(({ entry, line }) => `${entry}:${line}`)).toEqual(records)
  })

  it('reads a long line of one sign in linear time', () => {
    const source = `[^n]: x\n\na ${'='.repeat(100_000)}\n`
    const start = performance.now()
    expect(respellHiddenRuns(source, source)).toBeNull()
    expect(performance.now() - start).toBeLessThan(10_000)
  })
})
