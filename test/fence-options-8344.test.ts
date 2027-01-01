import { expect, it } from 'vitest'
import { fixEditsFor, fixSource } from '../lint/fix.ts'
import { lint } from '../lint/lint.ts'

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
