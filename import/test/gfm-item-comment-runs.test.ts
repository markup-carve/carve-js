// carve-js#6397 and the comment run after a raw HTML block: a run of line comments that opens any paragraph of an item
// leaves it, also in a one-item list, as `fmt` writes it (C2-B-138, C2-W-002).
import { describe, expect, it } from 'vitest'
import { format } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const CASES: [name: string, input: string, source: string][] = [
  ['a one-item list', '- <!-- x -->\n  b\n', '- %% x\n\n  b\n'],
  ['a one-item list with a run', '- <!-- c -->\n  <!-- d -->\n  y\n', '- %% c\n  %% d\n\n  y\n'],
  ['a one-item ordered list', '1. <!-- x -->\n   b\n', '. %% x\n\n  b\n'],
  ['a quoted one-item list', '> - <!-- x -->\n>   b\n', '> - %% x\n>\n>   b\n'],
  ['a run after a pre block', '- <pre>p</pre>\n  <!-- c -->\n  <!-- d -->\n  y\n- z\n',
    '- ```=html\n  <pre>p</pre>\n  ```\n  %% c\n  %% d\n\n  y\n- z\n'],
  ['a run after a script block', '- <script>s</script>\n  <!-- c -->\n  y\n- z\n',
    '- ```=html\n  <script>s</script>\n  ```\n  %% c\n\n  y\n- z\n'],
  ['a run after a processing instruction', '- <?php x ?>\n  <!-- c -->\n  y\n',
    '- ```=html\n  <?php x ?>\n  ```\n  %% c\n\n  y\n'],
  ['a run after a paragraph and a pre block', '- y\n  <pre>p</pre>\n  <!-- c -->\n  <!-- d -->\n  w\n- z\n',
    '- y\n\n  ```=html\n  <pre>p</pre>\n  ```\n  %% c\n  %% d\n\n  w\n- z\n'],
  ['a run that ends the item after a comment block', '- <span>s</span>\n  <!-- c --> y\n  <!-- c -->\n  <!-- d -->\n',
    '- `<span>`{=html}s`</span>`{=html}\n\n  ```=html\n  <!-- c --> y\n  ```\n  %% c\n  %% d\n'],
  ['a nested list', '- w\n  - <pre>p</pre>\n    <!-- c -->\n    y\n',
    '- w\n  - ```=html\n    <pre>p</pre>\n    ```\n    %% c\n\n    y\n'],
]

describe('a run of GFM comments that opens a paragraph of a list item', () => {
  it.each(CASES)('%s', (_name, input, source) => {
    const imported = importDocument(input, { from: 'gfm' }).source
    expect(imported).toBe(source)
    expect(format(imported)).toBe(imported)
  })
})
