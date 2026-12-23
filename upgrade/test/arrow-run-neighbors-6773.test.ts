// carve-js#6773: arrow runs beside a source that needs another rescue, beside reference keys and in unused footnotes.
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'
import { prose02 } from '../src/prose-ranges.ts'

describe('U-450 beside other source', () => {
  it.each([
    // A paragraph that starts with an attribute block needs the escape of U-256 too.
    ['{#i} x\n\na <=>\n', '\\{#i} x\n\na ⇔\n', ['U-256:1', 'U-450:3']],
    ['a <=>\n\n{#i} x\n', 'a ⇔\n\n\\{#i} x\n', ['U-256:3', 'U-450:1']],
    ['{#i} x <=>\n', '\\{#i} x ⇔\n', ['U-256:1', 'U-450:1']],
    // The text of a link is the key of its definition too.
    ['[a <=> b][]\n\n[a <=> b]: /url\n', '[a ⇔ b][a <=> b]\n\n[a <=> b]: /url\n', ['U-450:1']],
    ['[*a* <=> @c@][]\n\n[*a* <=> @c@]: /url\n', '[*a* ⇔ @c@][*a* <=> @c@]\n\n[*a* <=> @c@]: /url\n', ['U-450:1']],
    ['# a <=> b\n\n[a <=> b][]\n', '# a ⇔ b\n\n[a ⇔ b][]\n', ['U-450:1']],
    // The HTML does not show an unused footnote. It reads the same once it is referenced.
    ['a <=>\n\n[^n]: abc {key="@x <=> y@"}\n', 'a ⇔\n\n[^n]: abc {key="@x <=> y@"}\n', ['U-450:1']],
    ['a <=>\n\n[^n]: \\@ <https://a.com>== \\@\n', 'a ⇔\n\n[^n]: \\@ <https://a.com>== \\@\n', ['U-450:1']],
    ['# a <=> b\n\n[^n]: [a <=> b][]\n', '# a ⇔ b\n\n[^n]: [a ⇔ b][]\n', ['U-450:1']],
    ['a <=>\n\n[^n]: [a <=> b][missing]\n', 'a ⇔\n\n[^n]: [a <=> b][missing]\n', ['U-450:1']],
    ['a <=>\n\n[^n]: b <=>\n\n[^m]: c {key="@x <=> y@"}\n\n[^o]: d <=> [^m]\n',
      'a ⇔\n\n[^n]: b ⇔\n\n[^m]: c {key="@x <=> y@"}\n\n[^o]: d <=> [^m]\n', ['U-450:1']],
    // A footnote waits for the one it references, also where another one keeps its source.
    ['a <=>\n\n[^n]: b <=> [^m]\n\n[^m]: c <=>\n\n[^o]: d {key="x <=> y"}\n',
      'a ⇔\n\n[^n]: b ⇔ [^m]\n\n[^m]: c ⇔\n\n[^o]: d {key="x <=> y"}\n', ['U-450:1']],
    // No reference can show the second footnote of a key.
    ['a <=>\n\n[^n]: b\n\n[^n]: [c {key="x <=> y"}][]\n\n[c {key="x <=> y"}]: /u\n',
      'a ⇔\n\n[^n]: b\n\n[^n]: [c {key="x <=> y"}][]\n\n[c {key="x <=> y"}]: /u\n', ['U-450:1']],
  ])('upgrades %j', (source, output, records) => {
    const code = (text: string): string => text.replaceAll('@', '\u0060')
    const result = upgrade(code(source))
    expect(result.output).toBe(code(output))
    expect(result.check).toBe('pass')
    expect(result.records.map(({ entry, line }) => `${entry}:${line}`)).toEqual(records)
  })

  it('changes nothing where the second rescue would change the code of an unused footnote', () => {
    const source = 'a <=>\n\n{#i} x\n\n[^n]: @{#id}@ b <=>\n'.replaceAll('@', '\u0060')
    const result = upgrade(source)
    expect([result.output, result.check]).toEqual([source, 'mismatch'])
  })

  it('reads a footnote with more references than a call takes arguments', () => {
    const notes = `x[^x]\n\n[^x]: ${'[^y] '.repeat(130_000)}\n`
    expect(prose02(notes).unusedNotes).toEqual([])
  })

  it('reads an unused footnote as 0.1 does once a reference to it is added', () => {
    const { output } = upgrade('a <=>\n\n[^n]: b <=> [c <=>][]\n\n[c <=>]: /u\n')
    const referenced = upgrade('[^n]\n\na <=>\n\n[^n]: b <=> [c <=>][]\n\n[c <=>]: /u\n')
    expect(referenced.check).toBe('pass')
    expect(`[^n]\n\n${output}`).toBe(referenced.output)
  })
})
