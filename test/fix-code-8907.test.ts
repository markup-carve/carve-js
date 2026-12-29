import { describe, expect, it } from 'vitest'
import { EditMap } from '../lint/fix-map.ts'
import { fix } from '../public/index.ts'

type FixOptions = Parameters<typeof fix>[1]

const bullets = { rules: { 'djot-plus-bullet': 'on' } } as FixOptions
const bulletsAndPlus = { rules: { 'djot-plus-bullet': 'on', 'plus-attach': 'on' } } as FixOptions

describe('a line that is code once the marks around it are fixed (carve#8907)', () => {
  it.each([
    ['in a nested item', '+ + ```diff\n    + added\n    ```\n', '- - ```diff\n    + added\n    ```\n', 2],
    ['in one item', '+ ```diff\n  + added\n  ```\n', '- ```diff\n  + added\n  ```\n', 1],
    ['three items deep', '+ + + ```\n      + x\n      ```\n', '- - - ```\n      + x\n      ```\n', 3],
    ['in a quote', '> + + ```\n>     + x\n>     ```\n', '> - - ```\n>     + x\n>     ```\n', 2],
    ['behind another item', '- a\n+ + ```\n    + x\n    ```\n', '- a\n- - ```\n    + x\n    ```\n', 2],
    ['with two marks', '+ + ```\n    + + x\n    ```\n', '- - ```\n    + + x\n    ```\n', 2],
    ['in raw output', '+ + ```=html\n    + x\n    ```\n', '- - ```=html\n    + x\n    ```\n', 2],
    ['beside a mark that is none', '+ + ```\n    + x\n    ```\n\n+ + a\n\n    + b\n', '- - ```\n    + x\n    ```\n\n- - a\n\n    - b\n', 5],
  ])('keeps its plus %s', (_name, source, output, count) => {
    const result = fix(source, bullets)
    expect(result).toMatchObject({ output, applied: { 'djot-plus-bullet': count } })
    expect(fix(output, bullets).output).toBe(output)
  })

  it.each([
    ['bold text', '**b** x'],
    ['closing hashes', '# t ##'],
    ['the options of an inner fence', '``` py {1}\n    x\n    ```'],
  ])('keeps %s', (_name, line) => {
    const source = `+ + \`\`\`\`\n    \n    ${line}\n    \`\`\`\`\n`
    expect(fix(source, bullets)).toMatchObject({ output: source.replace('+ +', '- -'), applied: { 'djot-plus-bullet': 2 } })
  })

  it.each([
    ['title', '```js "~~foo~~"'],
    ['label', '``` y [**N**]'],
  ])('keeps the %s of an inner fence', (_name, opener) => {
    const source = `+ + ${opener}\n    + added\n    \`\`\`\n`
    expect(fix(source, bullets)).toMatchObject({ output: source.replace('+ +', '- -'), applied: { 'djot-plus-bullet': 2 } })
  })

  it.each([
    ['the body of a code block', '+ + ```\n    </#H-2-4>\n    ```\n'],
    ['a fence title', '+ + ```js "</#H-2-4>"\n    x\n    ```\n'],
  ])('keeps a heading id whose reference turns into %s', (_name, block) => {
    const source = `{$v}: 2.4\n\n= H {{ $v }}\n\n${block}`
    expect(fix(source, bullets)).toMatchObject({ output: source.replace('+ +', '- -'), applied: { 'djot-plus-bullet': 2 } })
  })

  it('moves a reference in the caption of a code block', () => {
    const block = '```js\nx\n```\n^ see </#H-2-4>\n'
    expect(fix(`{$v}: 2.4\n\n= H {{ $v }}\n\n${block}`, bullets).output)
      .toBe(`{$v}: 2.4\n\n{#H}\n= H {{ $v }}\n\n${block.replace('H-2-4', 'H')}`)
  })

  it('keeps a plus line that an earlier step would attach', () => {
    const source = '+ + ```\n    - a\n    +\n    b\n    ```\n'
    expect(fix(source, bulletsAndPlus).output).toBe(source.replace('+ +', '- -'))
  })

  it.each([
    ['a plus', '+ + +\n- + ```diff\n    + added\n    ```\n', '    + added\n'],
    ['fence options', '- + +\n+ ```\n  ``` y {1}\n  ```\n', '``` y {1}\n'],
  ])('keeps %s in code that a later plus fix moves', (_name, source, kept) => {
    const { output } = fix(source, bulletsAndPlus)
    expect(output).toContain(kept)
    expect(output).not.toContain('data-highlight')
  })

  it('keeps the bullets before a plus that is joined with the line below', () => {
    expect(fix('+ + +\n+ + a\n', bulletsAndPlus)).toMatchObject({ output: '- - - - a\n', applied: { 'djot-plus-bullet': 4 } })
  })

  it('keeps the bullets before a plus that the plus fix escapes', () => {
    expect(fix('+ apples\n\n# h\n\n+ + +\n+ + +\n```\nx\n```\n', bulletsAndPlus).output)
      .toBe('- apples\n\n# h\n\n- - - - \\+\n```\nx\n```\n')
  })

  it('keeps the fix of a definition label', () => {
    const source = '+ + + **b** x\n      ::: x\n+ [**N**]\n- + c\na\n\n[**N**]: /u\n'
    expect(fix(source, bullets).output).toBe('- - - *b* x\n      ::: x\n- [*N*]\n- - c\na\n\n[*N*]: /u\n')
  })

  it('follows lines that another fix inserts', () => {
    expect(fix('+ + ``` py {1}\n    + x\n    ```\n+ y\n', bullets).output)
      .toBe('- - {data-highlight=1}\n    ``` py\n    + x\n    ```\n- y\n')
  })

  it('still attaches the text below a fence without a closer', () => {
    expect(fix('- ```\n  x\n+\ny\n', bulletsAndPlus).output).toBe('- ```\n  x\n\n  y\n')
  })

  it('fixes several such items', () => {
    const source = '+ + ```\n    + x\n    ```\n'.repeat(5)
    expect(fix(source, bullets).output).toBe(source.replaceAll('+ +', '- -'))
  })

  it('maps offsets back past a large replacement without reading it again', () => {
    const text = 'é '.repeat(100_000)
    const map = new EditMap([{ start: 5, end: 9, text }])
    const started = process.cpuUsage()
    for (let i = 0; i < 5000; i++) if (map.source(5 + 300_000 + i) !== 9 + i) throw new Error(`offset ${i}`)
    const { user, system } = process.cpuUsage(started)
    expect((user + system) / 1000).toBeLessThan(500)
  })
})

describe('a rule that ten passes cannot finish', () => {
  const block = '+ + ```diff\n    + added\n    ```\n\n'

  it.each([11, 25, 61])('keeps all bullets of %i blocks and still applies the other rules', (count) => {
    const blocks = block.repeat(count)
    expect(fix(`**a** x\n\n${blocks}y\n`, bullets))
      .toMatchObject({ output: `*a* x\n\n${blocks}y\n`, applied: { 'markdown-strong-double-star': 1 } })
  })

  it('still applies a rule that is unfinished only because the bullets are', () => {
    const blocks = (count: number): string => '+ + ```diff\n    + added\n    ```\n'.repeat(count)
    const source = `${blocks(1)}_a **b_ c**\n::: |\n{a=} x\n:::\n${blocks(18)}[**N**][]\n\n${blocks(4)}[**N**]\n\n${blocks(7)}**b** and _e_\n`
    expect(fix(source, bullets).applied).toEqual({ 'markdown-strong-double-star': 1 })
  })
})
