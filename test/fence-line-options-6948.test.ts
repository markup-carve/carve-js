import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { importDocument } from '../import/src/index.ts'

const sample = '```js {1,3-5} showLineNumbers=42\nconst a = 1;\n```\n'

describe('carve#6948 line options', () => {
  it('moves complete option suffixes and keeps existing keys', () => {
    expect(fixSource(sample, {}).output).toBe('{.line-numbers data-highlight=1,3-5 data-line-start=42}\n```js\nconst a = 1;\n```\n')
    const source = '{data-highlight=9}\n```js {1,3} showLineNumbers\na\n```\n'
    expect(fixSource(source, {}).output).toBe('{data-highlight=9 .line-numbers}\n```js\na\n```\n')
  })

  it('keeps reversed ranges and unknown metadata for review', () => {
    for (const suffix of ['{3-1}', '{0}', '{9999999999999999999999-9999999999999999999998}', 'title=hello']) {
      const source = `\`\`\`js ${suffix}\na\n\`\`\`\n`
      expect(fixSource(source, {}).output).toBe(source)
    }
  })

  it('keeps a list item when it inserts attributes', () => {
    const source = '- ```js {1}\n  a\n  ```\n'
    expect(fixSource(source, {}).output).toBe('- {data-highlight=1}\n  ```js\n  a\n  ```\n')
    const nested = '- > ```js {1}\n  > a\n  > ```\n'
    expect(fixSource(nested, {}).output).toBe('- > {data-highlight=1}\n  > ```js\n  > a\n  > ```\n')
    const priorItem = '- {x=1}\n- ```js {1}\n  a\n  ```\n'
    expect(fixSource(priorItem, {}).output).toBe('- {x=1}\n- {data-highlight=1}\n  ```js\n  a\n  ```\n')
    const sameItem = '- {data-highlight=9}\n  ```js {1}\n  a\n  ```\n'
    expect(fixSource(sameItem, {}).output).toBe('- {data-highlight=9}\n  ```js\n  a\n  ```\n')
    const similarClass = '{.line-numbers-extra}\n```js showLineNumbers\na\n```\n'
    expect(fixSource(similarClass, {}).output).toBe('{.line-numbers-extra .line-numbers}\n```js\na\n```\n')
  })

  it('does not merge attributes into preceding prose', () => {
    const source = 'Some text {data-highlight=9}\n```js {1} showLineNumbers\na\n```\n'
    expect(fixSource(source, {}).output).toContain('Some text {data-highlight=9}\n')
    const separateLine = 'text\n{x=1}\n```js {1}\na\n```\n'
    expect(fixSource(separateLine, {}).output).toBe('text\n{x=1}\n\n{data-highlight=1}\n```js\na\n```\n')
    expect(fixSource('text\n```js {1}\na\n```\n', {}).output).toBe('text\n\n{data-highlight=1}\n```js\na\n```\n')
  })

  it('handles alphabetic list items, titles, labels, and tabs', () => {
    for (const prefix of ['a. ', 'A) ']) {
      const input = `${prefix}\`\`\`js {1}\n${' '.repeat(prefix.length)}a\n${' '.repeat(prefix.length)}\`\`\`\n`
      expect(fixSource(input, {}).output).toBe(`${prefix}{data-highlight=1}\n${' '.repeat(prefix.length)}\`\`\`js\n${' '.repeat(prefix.length)}a\n${' '.repeat(prefix.length)}\`\`\`\n`)
    }
    for (const middle of [' "title"', ' [label]', '\t']) {
      const input = `\`\`\`js${middle} {1}\na\n\`\`\`\n`
      expect(fixSource(input, {}).output).toBe(`{data-highlight=1}\n\`\`\`js${middle === '\t' ? '' : middle}\na\n\`\`\`\n`)
    }
    expect(fixSource('```js\t{1}\na\n```\n', {}).output).toBe('{data-highlight=1}\n```js\na\n```\n')
  })

  it('leaves unknown words while fixing independent recognized suffixes', () => {
    const source = sample + '\n```js title=unknown\nb\n```\n'
    const fixed = fixSource(source, {})
    expect(fixed.applied['fence-title-syntax']).toBe(1)
    expect(fixed.output).toContain('```js title=unknown')
  })

  it('imports the same options through Markdown and GFM', () => {
    for (const from of ['markdown', 'gfm'] as const) {
      const result = importDocument(sample, { from })
      expect(result.tree.children[0]?.attrs).toEqual({ classes: ['line-numbers'],
        keyValues: [['data-highlight', '1,3-5'], ['data-line-start', '42']] })
      expect(result.source).toContain('{.line-numbers data-highlight=1,3-5 data-line-start=42}')
    }
  })

  it('keeps a literal language- prefix in Markdown info strings', () => {
    const source = '```language-js showLineNumbers\na\n```\n'
    expect(importDocument(source, { from: 'markdown' }).source).toBe('{.line-numbers}\n```language-js\na\n```\n')
  })

  it('covers 1,000 language, range, start, container, and merge variants', () => {
    let checked = 0
    for (const [lang, range, start, prefix, existing] of variants()) {
      const source = `${existing ? prefix + existing : ''}${prefix}\`\`\`${lang} ${range} ${start}\n${prefix}a\n${prefix}\`\`\`\n`
      const fixed = fixSource(source, {})
      expect(fixed.applied['fence-title-syntax'], source).toBe(1)
      expect(fixed.output, source).not.toContain(`${range} ${start}`)
      expect(fixSource(fixed.output, {}).output, source).toBe(fixed.output)
      checked++
    }
    expect(checked).toBe(1000)
  })
})

function* variants(): Generator<[string, string, string, string, string]> {
  for (const lang of ['js', 'php', 'rust', 'ts', 'python'])
    for (const range of ['{1}', '{1,3}', '{1-3}', '{1,3-5}', '{2-8}'])
      for (const start of ['showLineNumbers', 'showLineNumbers=42', 'showLineNumbers{42}', ':line-numbers', ':line-numbers=42'])
        for (const prefix of ['', '> ', '> > ', '  '])
          for (const existing of ['', '{data-highlight=9}\n']) yield [lang, range, start, prefix, existing]
}
