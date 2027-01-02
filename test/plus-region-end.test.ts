// C2-B-249, C2-B-250 (carve#7921, Reading A): a sibling block after the target ends the attachment region; a line whose
// virtual reading places it in the target stays.
import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { lint } from '../lint/lint.ts'
import { parseWithDiagnostics, render } from '../src/index.ts'
import { includes } from './support/includes.ts'

describe('attachment region end', () => {
  it.each([
    ['- a\n+\n# h\nz\n', '<ul>\n  <li>a\n    <h1 id="h">h</h1>\n  </li>\n</ul>\n<p>z</p>\n'],
    ['1. a\n+\n1. b\n- c\n', '<ol>\n  <li>a\n    <ol>\n      <li>b</li>\n    </ol>\n  </li>\n</ol>\n<ul>\n  <li>c</li>\n</ul>\n'],
    ['- +\n# h\nz\n', '<ul>\n  <li>\n    <h1 id="h">h</h1>\n  </li>\n</ul>\n<p>z</p>\n'],
    // An alphabetic marker does not continue a Roman list (C2-B-050).
    ['- a\n+\ni. b\na. c\n', '<ul>\n  <li>a\n    <ol type="i">\n      <li>b</li>\n    </ol>\n  </li>\n</ul>\n<ol type="a">\n  <li>c</li>\n</ol>\n'],
    ['- a\n+\n- b\n1. c\n', '<ul>\n  <li>a\n    <ul>\n      <li>b</li>\n    </ul>\n  </li>\n</ul>\n<ol>\n  <li>c</li>\n</ol>\n'],
    // A term owns no lines, so a line that is no mark of the list closes the description list (C2-B-071, C2-B-234).
    ['- +\n:: x\nlazy\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n    </dl>\n  </li>\n</ul>\n<p>lazy</p>\n'],
    ['- +\n:: x\n^ cap\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n    </dl>\n  </li>\n</ul>\n<p>^ cap</p>\n'],
    ['- +\n:: x\n1. b\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n    </dl>\n  </li>\n</ul>\n<ol>\n  <li>b</li>\n</ol>\n'],
    // carve-js#6702: any sibling block below the description list ends the region, also below a closed description block.
    ['- +\n:: x\nb\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n    </dl>\n  </li>\n</ul>\n<p>b</p>\n'],
    ['- +\n:: x\n# b\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n    </dl>\n  </li>\n</ul>\n<section id="b">\n  <h1>b</h1>\n</section>\n'],
    ['- a\n+\n:: x\n: # h\nz\n', '<ul>\n  <li>a\n    <dl>\n      <dt>x</dt>\n      <dd>\n        <h1 id="h">h</h1>\n      </dd>\n    </dl>\n  </li>\n</ul>\n<p>z</p>\n'],
    // Three blank lines held back by an unclosed body end the list, so the marker is a sibling (C2-B-052, carve#8478).
    ['- +\n:: x\n: ```\n\n\n\n:: y\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n      <dd>\n        <pre><code></code></pre>\n      </dd>\n    </dl>\n  </li>\n</ul>\n<dl>\n  <dt>y</dt>\n</dl>\n'],
    ['- +\n1. ```\n\n\n\n2. y\n', '<ul>\n  <li>\n    <ol>\n      <li>\n        <pre><code></code></pre>\n      </li>\n    </ol>\n  </li>\n</ul>\n<ol start="2">\n  <li>y</li>\n</ol>\n'],
    // An attribute line that pends in the target quote leaves the quote open, not the region.
    ['- a\n+\n> {.b}\n# h\n', '<ul>\n  <li>a\n    <blockquote><p>{.b}</p></blockquote>\n  </li>\n</ul>\n<section id="h">\n  <h1>h</h1>\n</section>\n'],
    ['- a\n+\n- {.b}\n# h\n', '<ul>\n  <li>a\n    <ul>\n      <li>{.b}</li>\n    </ul>\n  </li>\n</ul>\n<section id="h">\n  <h1>h</h1>\n</section>\n'],
  ])('ends the region before the sibling in %j', (source, html) => {
    expect(render(source)).toBe(html.trimEnd())
  })

  it.each([
    // A label continues on a line indented past its marker (C2-B-234).
    ['- a\n+\n# h\n z\n', '<ul>\n  <li>a\n    <h1 id="h-z">h\nz</h1>\n  </li>\n</ul>\n'],
    // A marker of the target list's own kind continues the target.
    ['- a\n+\n1. b\n2. c\n', '<ul>\n  <li>a\n    <ol>\n      <li>b</li>\n      <li>c</li>\n    </ol>\n  </li>\n</ul>\n'],
    // A line of quote marks reads as a blank line of the target quote.
    ['- a\n+\n> q\n>\n', '<ul>\n  <li>a\n    <blockquote><p>q</p></blockquote>\n  </li>\n</ul>\n'],
    // A mark at the column of the description list keeps it.
    ['- +\n:: x\n:: y\n: d\n: e\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n      <dt>y</dt>\n      <dd>d</dd>\n      <dd>e</dd>\n    </dl>\n  </li>\n</ul>\n'],
    // An open stanza takes a lazy line, in a description and in a quote (C2-B-024).
    ['- +\n:: x\n: ::: |\n  first\nlazy\n  second\n  :::\n', '<ul>\n  <li>\n    <dl>\n      <dt>x</dt>\n      <dd>\n        <div class="line-block">\n          <p>first<br>\nlazy<br>\nsecond</p>\n        </div>\n      </dd>\n    </dl>\n  </li>\n</ul>\n'],
    ['- a\n+\n> ::: |\n> first\nlazy\n> second\n> :::\n', '<ul>\n  <li>a\n    <blockquote>\n      <div class="line-block">\n        <p>first<br>\nlazy<br>\nsecond</p>\n      </div>\n    </blockquote>\n  </li>\n</ul>\n'],
    // A comment-only line closes no table and separates no caption (C2-B-137, carve#8471).
    ['- +\n| a |\n%% c\n^ cap\n', '<ul>\n  <li>\n    <table>\n      <caption>cap</caption>\n      <tbody>\n        <tr><td>a</td></tr>\n      </tbody>\n    </table>\n  </li>\n</ul>\n'],
    ['- +\n| a |\n%% c\n| b |\n', '<ul>\n  <li>\n    <table>\n      <tbody>\n        <tr><td>a</td></tr>\n        <tr><td>b</td></tr>\n      </tbody>\n    </table>\n  </li>\n</ul>\n'],
    // Two blank lines do not end the target list.
    ['- +\n1. ```\n\n\n2. y\n', '<ul>\n  <li>\n    <ol>\n      <li>\n        <pre><code></code></pre>\n      </li>\n      <li><p>y</p></li>\n    </ol>\n  </li>\n</ul>\n'],
  ])('keeps the line in the target in %j', (source, html) => {
    expect(render(source)).toBe(html.trimEnd())
  })

  // C2-B-246, C2-B-251: behind the host prefix a line of only quote marks opens a quote, the target of the region.
  it.each([
    ['> a\n+\n%% z\n> \n', '> a\n>\n> %% z\n> >\n'],
    ['> a\n+\n>\n', '> a\n>\n> >\n'],
    ['> a\n+\n> \n> b\n', '> a\n>\n> >\n> > b\n'],
    ['> a\n+\n{.x}\n> \nb\n', '> a\n>\n> {.x}\n> >\nb\n'],
    ['> - a\n+\n%% z\n> \n', '> - a\n>\n>   %% z\n>   >\n'],
  ])('opens a quote at the quote marks of %j', (source, free) => {
    expect(render(source)).toBe(render(free))
    expect(render(source).match(/<blockquote/g)).toHaveLength(2)
    expect(fixSource(source, { rules: { 'plus-attach': 'on' } }).output.replace(/ +$/gm, '')).toBe(free)
  })

  // C2-B-252, C2-B-253 (carve#8476): the code is that of the plus-free form.
  it.each([
    ['- a\n+\n```\n    \nx\n```\n', '- a\n\n  ```\n\n  x\n  ```\n', '\nx\n'],
    ['- a\n+\n> ```\n>    \n> x\n', '- a\n\n  > ```\n  >    \n  > x\n', '   \nx\n'],
  ])('reads the code of %j as its plus-free form', (source, free, code) => {
    expect(fixSource(source, { rules: { 'plus-attach': 'on' } }).output).toBe(free)
    expect(render(source)).toBe(render(free))
    expect(render(source)).toContain(`<pre><code>${code}</code></pre>`)
  })

  // C2-B-256 (carve#8476): the plus ends a body that opened left of the content column of its item.
  it.each([
    ['> a\n+\n- ***\n%% x\n ```\n+\nx\n', '> a\n>\n> - ***\n> %% x\n>  ```\n>   ```\n>\n>   x\n',
      '<blockquote>\n  <p>a</p>\n  <ul>\n    <li>\n      <hr>\n      <pre><code></code></pre>\n      <p>x</p>\n    </li>\n  </ul>\n</blockquote>'],
    ['- a\n\n ```\n y\n+\nx\n', '- a\n\n ```\n y\n  ```\n\n  x\n',
      '<ul>\n  <li>a\n    <pre><code>y\n</code></pre>\n    <p>x</p>\n  </li>\n</ul>'],
    ['1. a\n\n  %%%%\n+\nx\n', '1. a\n\n  %%%%\n   %%%%\n\n   x\n', '<ol>\n  <li>a\n    <p>x</p>\n  </li>\n</ol>'],
    // The plus stands between the closed block and the caption line.
    ['- a\n\n ```\n+\n^ c\n', '- a\n\n ```\n  ```\n\n  ^ c\n',
      '<ul>\n  <li>a\n    <pre><code></code></pre>\n    <p>^ c</p>\n  </li>\n</ul>'],
    // At the content column, right of it and in a quote the body goes on.
    ['- a\n\n  ```\n+\nx\n', '- a\n\n  ```\n\n  x\n', '<ul>\n  <li>a\n    <pre><code>\nx\n</code></pre>\n  </li>\n</ul>'],
    ['- a\n\n   ```\n+\nx\n', '- a\n\n   ```\n\n  x\n', '<ul>\n  <li>a\n    <pre><code>\nx\n</code></pre>\n  </li>\n</ul>'],
    ['> ```\n+\nx\n', '> ```\n>\n> x\n', '<blockquote>\n  <pre><code>\nx\n</code></pre>\n</blockquote>'],
    // A line block is stripped by the content column (C2-B-130).
    ['- a\n\n ::: |\n+\nx\n', '- a\n\n ::: |\n\n  x\n',
      '<ul>\n  <li>a\n    <div class="line-block">\n      <p>x</p>\n    </div>\n  </li>\n</ul>'],
  ])('ends or keeps the body above the plus in %j', (source, free, html) => {
    expect(fixSource(source, { rules: { 'plus-attach': 'on' } }).output).toBe(free)
    expect(render(source)).toBe(html)
    expect(render(free)).toBe(html)
  })

  it.each([
    ['- a\n\n ```\n y\n+\nx\n', 'The ``` fence opened here has no closing fence; a continuation marker on line 5 ends it. '
      + 'Add a closing ``` where the code should stop.'],
    ['- a\n\n %%%\n+\nx\n', 'The %%% comment fence opened here has no closing fence; a continuation marker on line 4 ends it. '
      + 'Add a closing %%% where the comment should stop.'],
    // A plus followed by a blank line is text, so the body ends with its item.
    ['- a\n\n ```\n y\n+\n\nx\n', 'The ``` fence opened here has no closing fence; it ends at the end of its container on line 4. '
      + 'Add a closing ``` where the code should stop.'],
  ])('reports the unclosed body in %j', (source, message) => {
    expect(lint(source).filter((entry) => entry.code.startsWith('unclosed-')).map((entry) => entry.message)).toEqual([message])
  })

  it('names the line of each ended body in a document with several', () => {
    const source = '- a\n\n ```\n+\nx\n\n> ```\n\n- b\n\n %%%\n+\ny\n'
    const lines = lint(source).filter((entry) => entry.code.startsWith('unclosed-')).map((entry) => /line (\d+)/.exec(entry.message)?.[1])
    expect(lines).toEqual(['4', '7', '12'])
  })

  it.each([
    ['intro\n- a\n\n %%%\n+\nx\n', '{{ b @lines:2-6 }}\n', '; a continuation marker on line 5 ends it.'],
    ['intro\n> ```\n> y\n\nx\n', '{{ b @lines:2-5 }}\n', '; it ends at the end of its container on line 3.'],
  ])('counts the line of the report in the included file %j', (b, source, ending) => {
    const { diagnostics } = parseWithDiagnostics(source, { includes: includes({ b }) })
    expect(diagnostics.map((entry) => entry.message)).toEqual([expect.stringContaining(ending)])
  })

  it('writes the plus-free form with the sibling outside the host', () => {
    expect(fixSource('- a\n+\n# h\nz\n', { rules: { 'plus-attach': 'on' } }).output).toBe('- a\n\n  # h\nz\n')
  })
})
