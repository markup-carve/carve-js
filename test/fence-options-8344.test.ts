import { expect, it } from 'vitest'
import { fixEditsFor, fixSource } from '../lint/fix.ts'
import { lint } from '../lint/lint.ts'
import { parse } from '../src/index.ts'

it('preserves attached keys and continues the same item (carve#8344)', () => {
  expect(fixSource('{data-highlight=2}\n{.x}\n```js {1} showLineNumbers\na\nb\n```\n', {}).output)
    .toBe('{data-highlight=2}\n{.x .line-numbers}\n```js\na\nb\n```\n')
  expect(fixSource('. ```js showLineNumbers\n  a\n  ```\n', {}).output)
    .toBe('. {.line-numbers}\n  ```js\n  a\n  ```\n')
  expect(fixSource('> . {data-line-start=7}\n>   {.line-numbers}\n>   {.x}\n>   ```js {2} showLineNumbers=3\n>   a\n>   ```\n', {}).output)
    .toBe('> . {data-line-start=7}\n>   {.line-numbers}\n>   {.x data-highlight=2}\n>   ```js\n>   a\n>   ```\n')
  expect(fixSource('{:en}\n```js showLineNumbers\na\n```\n', {}).output)
    .toBe('{:en .line-numbers}\n```js\na\n```\n')
  expect(fixSource('{DATA-HIGHLIGHT=7}\n{data-highlight=9}\n```js {1} showLineNumbers\na\n```\n', {}).output)
    .toBe('{DATA-HIGHLIGHT=7}\n{data-highlight=9 .line-numbers}\n```js\na\n```\n')
  expect(fixSource('{.x}\n%% {note}\n```js showLineNumbers\na\n```\n', {}).output)
    .toBe('{.x .line-numbers}\n%% {note}\n```js\na\n```\n')
  expect(fixSource('{table}\n```csv showLineNumbers\na,b\n1,2\n```\n', {}).output)
    .toBe('{table}\n```csv showLineNumbers\na,b\n1,2\n```\n')
})

it('keeps the first opener independent of a later attribute stack', () => {
  const later = '\n{.x}\n```js title=unknown\na\n```\n'
  expect(fixSource('```js showLineNumbers\na\n```\n' + later, {}).output)
    .toBe('{.line-numbers}\n```js\na\n```\n' + later)
})

it('locates the closing brace in the original bytes across a comment', () => {
  const input = '\uFEFF{title="Hello"}\n%% note\n```js showLineNumbers\na\n```\n'
  expect(fixSource(input, {}).output).toBe('\uFEFF{title="Hello" .line-numbers}\n%% note\n```js\na\n```\n')
})

it.each([
  '{table}\n``` csv {1,3}\na,b\n```\n',
  '{table}\n%% note\n```csv {1,3}\na,b\n```\n',
  '> . {table .x}\n>   ```tsv showLineNumbers\n>   a\tb\n>   ```\n',
])('offers no line-option fix on a fence that is a table in %j (carve-js#6765)', (source) => {
  const options = { rules: { 'unattached-block-attribute': 'off' as const } }
  const finding = lint(source).find((entry) => entry.code === 'fence-title-syntax')
  expect(finding).toBeDefined()
  expect(finding && fixEditsFor(source, finding)).toBeNull()
  expect(fixSource(source, options)).toEqual({ output: source, applied: {} })
})

const ATTRIBUTES = new Set(['pos', 'srcByteLength', 'attrs'])
const bare = (source: string): string =>
  JSON.stringify(parse(source), (key, value: unknown) => (ATTRIBUTES.has(key) ? undefined : value))

it.each([
  ['a heading', '== Guide\n  ```js {1}\n  run()\n  ```\n', '== Guide\n\n  {data-highlight=1}\n  ```js\n  run()\n  ```\n'],
  ['a heading in a quote', '> == Guide\n>   ```js {1}\n>   run()\n>   ```\n',
    '> == Guide\n>\n>   {data-highlight=1}\n>   ```js\n>   run()\n>   ```\n'],
  ['an abbreviation', '*[API]: Interface\n  ```js {1}\n  run()\n  ```\n\nUse the API.\n',
    '*[API]: Interface\n\n  {data-highlight=1}\n  ```js\n  run()\n  ```\n\nUse the API.\n'],
  ['a link definition', '[Guide][ref]\n\n[ref]: /a\n  ```js {1}\n  run()\n  ```\n',
    '[Guide][ref]\n\n[ref]: /a\n\n  {data-highlight=1}\n  ```js\n  run()\n  ```\n'],
  ['a line break of CRLF', '== Guide\r\n  ```js {1}\r\n  run()\r\n  ```\r\n',
    '== Guide\r\n\r\n  {data-highlight=1}\r\n  ```js\r\n  run()\r\n  ```\r\n'],
  ['item attributes', '-{.code} ```js {1}\n         run()\n         ```\n',
    '-{.code} {data-highlight=1}\n         ```js\n         run()\n         ```\n'],
  ['item attributes that hold a quote mark', '1.{title="a > b }"} ```js {1}\n   run()\n   ```\n',
    '1.{title="a > b }"} {data-highlight=1}\n                    ```js\n   run()\n   ```\n'],
  ['a task box', '- [!] ```js {1}\n      run()\n      ```\n', '- [!] {data-highlight=1}\n      ```js\n      run()\n      ```\n'],
  ['a task box with attributes', '1.{.a} [x] ```js {1}\n           run()\n           ```\n',
    '1.{.a} [x] {data-highlight=1}\n           ```js\n           run()\n           ```\n'],
  ['item attributes in single quotes', "-{title='a } b'} ```js {1}\n  run()\n  ```\n",
    "-{title='a } b'} {data-highlight=1}\n                 ```js\n  run()\n  ```\n"],
  ['a task box behind two spaces', 'A.  [x] ```js {1}\n        run()\n        ```\n',
    'A.  [x] {data-highlight=1}\n        ```js\n        run()\n        ```\n'],
  ['a line of a nonbreaking space', '\u00a0\n```js {1}\na\n```\n', '\u00a0\n\n{data-highlight=1}\n```js\na\n```\n'],
  ['a byte order mark', '\uFEFF```js {1}\na\n```\n', '\uFEFF{data-highlight=1}\n```js\na\n```\n'],
  ['a blank line behind a byte order mark', '\uFEFF\n```js {1}\na\n```\n', '\uFEFF\n{data-highlight=1}\n```js\na\n```\n'],
  ['a footnote', 'A[^n]\n\n[^n]: ```js {1}\n      run()\n      ```\n', 'A[^n]\n\n[^n]: {data-highlight=1}\n      ```js\n      run()\n      ```\n'],
])('keeps the tree when it moves the options of a fence at %s', (_name, source, fixed) => {
  expect(fixSource(source, {})).toEqual({ output: fixed, applied: { 'fence-title-syntax': 1 } })
  expect(bare(fixed)).toBe(bare(source))
})

it('fixes each fence of a document on its own', () => {
  const good = '```js {1}\na\n```\n\n'
  const heading = '== H\n  ```js {2}\n  b\n  ```\n\n'
  expect(fixSource(good + heading + good, {}).output).toBe('{data-highlight=1}\n```js\na\n```\n\n'
    + '== H\n\n  {data-highlight=2}\n  ```js\n  b\n  ```\n\n{data-highlight=1}\n```js\na\n```\n\n')
})

it.each([5, 9])('leaves the passes of the other rules to them in %i lists', (count) => {
  const settings = { rules: { 'djot-plus-bullet': 'on' as const } }
  const source = '+ + ```diff {1}\n    + added\n    ```\n\n'.repeat(count)
  expect(fixSource(source, settings)).toEqual({ output: '- - {data-highlight=1}\n    ```diff\n    + added\n    ```\n\n'.repeat(count),
    applied: { 'djot-plus-bullet': 2 * count, 'fence-title-syntax': count } })
})
