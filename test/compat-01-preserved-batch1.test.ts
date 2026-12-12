import { expect, it } from 'vitest'
import { render, format } from '../src/index.js'

// Complete 0.1 output assertions retained by 0.2, one named pin per ledger row.

it("compat 0.1 row 164", () => {
  expect(render("- a\n  - b\n    %%%\n      ::: |\n: d\n    %%%\n").trimEnd()).toBe("<ul>\n  <li>a\n    <ul>\n      <li>b</li>\n    </ul>\n  </li>\n</ul>\n<p>: d</p>")
})

it("compat 0.1 row 278", () => {
  expect(render(":: m\n: l\n     ```\ne\n     ```\n").trimEnd()).toBe("<dl>\n  <dt>m</dt>\n  <dd>\n    <p>l</p>\n    <pre><code></code></pre>\n  </dd>\n</dl>\n<p>e</p>\n<pre><code></code></pre>")
})

it("compat 0.1 row 281", () => {
  expect(render(":: m\n: l\n\n     ```\ne\n     ```\n").trimEnd()).toBe("<dl>\n  <dt>m</dt>\n  <dd>\n    <p>l</p>\n    <pre><code></code></pre>\n  </dd>\n</dl>\n<p>e</p>\n<pre><code></code></pre>")
})

it("compat 0.1 row 282", () => {
  expect(render(":: m\n: l\n     ```\n# h\n     ```\n").trimEnd()).toBe("<dl>\n  <dt>m</dt>\n  <dd>\n    <p>l</p>\n    <pre><code></code></pre>\n  </dd>\n</dl>\n<section id=\"h\">\n  <h1>h</h1>\n  <pre><code></code></pre>\n</section>")
})

it("compat 0.1 row 285", () => {
  expect(render("- a\n    ```\n    b\ny\n    ```\n").trimEnd()).toBe("<ul>\n  <li>a\n    <pre><code>b\n</code></pre>\n  </li>\n</ul>\n<p>y</p>\n<pre><code></code></pre>")
})

it("compat 0.1 row 842", () => {
  expect(format("{*a {% x %}*}\n")).toBe("{*a {% x %}*}\n")
})

it("compat 0.1 row 1624", () => {
  expect(format("a\n1. x\n")).toBe("a\n1. x\n")
})

it("compat 0.1 row 1645", () => {
  expect(format("- > a `b\n  > 1. x`\n")).toBe("- > a `b\n  > 1. x`\n")
})

it("compat 0.1 row 1725", () => {
  expect(render("{%%}{% x %}\n").trimEnd()).toBe("")
})

it("compat 0.1 row 2233", () => {
  expect(render("::: note\n- a\n  1. %%%\n     n\n %%%\n:::\n").trimEnd()).toBe("<aside class=\"admonition note\" aria-label=\"Note\">\n  <ul>\n    <li>a\n      <ol>\n        <li></li>\n      </ol>\n    </li>\n  </ul>\n</aside>")
})

it("compat 0.1 row 2821", () => {
  expect(render(":: A term that\nwraps\n: def\n").trimEnd()).toBe("<dl>\n  <dt>A term that</dt>\n</dl>\n<p>wraps\n: def</p>")
})

it("compat 0.1 row 2990", () => {
  expect(render("- :: term\n  : payload\n    ```\n    code\n  ```\nafter\n").trimEnd()).toBe("<ul>\n  <li>\n    <dl>\n      <dt>term</dt>\n      <dd>\n        <p>payload</p>\n        <pre><code>code\n</code></pre>\n      </dd>\n    </dl>\n    <pre><code></code></pre>\n  </li>\n</ul>\n<p>after</p>")
})

it("compat 0.1 row 2991", () => {
  expect(render("- :: term\n  : payload\n     ```\n     code\n    ```\nafter\n").trimEnd()).toBe("<ul>\n  <li>\n    <dl>\n      <dt>term</dt>\n      <dd>\n        <p>payload</p>\n        <pre><code>code\n</code></pre>\n      </dd>\n    </dl>\n  </li>\n</ul>\n<p>after</p>")
})

it("compat 0.1 row 2992", () => {
  expect(render("1. :: term\n   : payload\n      ```\n      code\n     ```\nafter\n").trimEnd()).toBe("<ol>\n  <li>\n    <dl>\n      <dt>term</dt>\n      <dd>\n        <p>payload</p>\n        <pre><code>code\n</code></pre>\n      </dd>\n    </dl>\n  </li>\n</ol>\n<p>after</p>")
})

it("compat 0.1 row 2994", () => {
  expect(render("> - :: term\n>   : payload\n>      ```\n>      code\n>     ```\n> after\n").trimEnd()).toBe("<blockquote>\n  <ul>\n    <li>\n      <dl>\n        <dt>term</dt>\n        <dd>\n          <p>payload</p>\n          <pre><code>code\n</code></pre>\n        </dd>\n      </dl>\n    </li>\n  </ul>\n  <p>after</p>\n</blockquote>")
})

it("compat 0.1 row 2995", () => {
  expect(render("> - :: term\n>   : payload\n>     ```\n>     code\n>   ```\n> after\n").trimEnd()).toBe("<blockquote>\n  <ul>\n    <li>\n      <dl>\n        <dt>term</dt>\n        <dd>\n          <p>payload</p>\n          <pre><code>code\n</code></pre>\n        </dd>\n      </dl>\n      <pre><code></code></pre>\n    </li>\n  </ul>\n  <p>after</p>\n</blockquote>")
})

it("compat 0.1 row 3474", () => {
  expect(render("- a\n  - a\n \t- a\n  \t  ```\n  \t  c\n  \t  ```\n").trimEnd()).toBe("<ul>\n  <li>a\n    <ul>\n      <li>a\n        <ul>\n          <li>a\n            <pre><code>c\n</code></pre>\n          </li>\n        </ul>\n      </li>\n    </ul>\n  </li>\n</ul>")
})

it("compat 0.1 row 4284", () => {
  expect(render("- b\n  : ::: |\n    v\n    %%%\nx\n").trimEnd()).toBe("<ul>\n  <li>b\n: ::: |\nv</li>\n</ul>\n<p>x</p>")
})

it("compat 0.1 row 4285", () => {
  expect(render("- a\n  - b\n    : ::: |\n      v\n      %%%\n      hidden\nx\n").trimEnd()).toBe("<ul>\n  <li>a\n    <ul>\n      <li>b\n: ::: |\nv</li>\n    </ul>\n  </li>\n</ul>\n<p>x</p>")
})

it("compat 0.1 row 4295", () => {
  expect(render("a >= b\n").trimEnd()).toBe("<p>a ≥ b</p>")
})

it("compat 0.1 row 4911", () => {
  expect(render("-{.x} {.x\n     .y}\n  - next\n").trimEnd()).toBe("<ul>\n  <li class=\"x\">{.x\n.y}\n    <ul>\n      <li>next</li>\n    </ul>\n  </li>\n</ul>")
})

it("compat 0.1 row 4912", () => {
  expect(render("1.{.x} {.x\n      .y}\n  word\n").trimEnd()).toBe("<ol>\n  <li class=\"x\">{.x\n.y}\nword</li>\n</ol>")
})

it("compat 0.1 row 5114", () => {
  expect(render("::: |\n ~~~\n:::\n ~~~\n\nafter\n").trimEnd()).toBe("<div class=\"line-block\">\n  <p>&nbsp;~~~</p>\n</div>\n<p>&nbsp;~~~</p>\n<p>after</p>")
})

it("compat 0.1 row 5115", () => {
  expect(render("::: |\n ~~~\n:::\n ~~~\n\nafter\n").trimEnd()).toBe("<div class=\"line-block\">\n  <p> ~~~</p>\n</div>\n<p> ~~~</p>\n<p>after</p>")
})

it("compat 0.1 row 5127", () => {
  expect(render("::: note\n::: |\n%%%\n:::\n%%%\n:::\n:::").trimEnd()).toBe("<aside class=\"admonition note\" aria-label=\"Note\">\n  <div class=\"line-block\">\n\n  </div>\n</aside>")
})

it("compat 0.1 row 5267", () => {
  expect(render("[^f]: n\n+\n%%%\na\n\n  b\n- x\n\nx[^f]\n").trimEnd()).toBe("")
})

it("compat 0.1 row 5370", () => {
  expect(render("[t[x](/u){title=\"ok\"}y](/z)\n").trimEnd()).toBe("<p><a href=\"/z\">txy</a></p>")
})

it("compat 0.1 row 6558", () => {
  expect(render("- > {% a\n  >  b\n  >  z %}\n").trimEnd()).toBe("<ul>\n  <li>\n    <blockquote>\n\n    </blockquote>\n  </li>\n</ul>")
})

it("compat 0.1 row 7067", () => {
  expect(render("[^n]: i\n  . %%%\n    n\n%%%\nzz\n\n[^n]\n").trimEnd()).toBe("<p>zz</p>\n<p><a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a></p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>i</p>\n      <ol>\n        <li></li>\n      </ol>\n      <p><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it("compat 0.1 row 7584", () => {
  expect(render("> :: t\n> : %% c\npara\n").trimEnd()).toBe("<blockquote>\n  <dl>\n    <dt>t</dt>\n    <dd></dd>\n  </dl>\n</blockquote>\n<p>para</p>")
})

it("compat 0.1 row 7608", () => {
  expect(render(">\n> :: m\n> : l\n  >\n").trimEnd()).toBe("<blockquote>\n  <dl>\n    <dt>m</dt>\n    <dd>l</dd>\n  </dl>\n</blockquote>")
})

it("compat 0.1 row 7609", () => {
  expect(render(">\n> :: m\n> : l\n  ||\n").trimEnd()).toBe("<blockquote>\n  <dl>\n    <dt>m</dt>\n    <dd>l</dd>\n  </dl>\n</blockquote>\n<table>\n  <tbody>\n    <tr><td></td></tr>\n  </tbody>\n</table>")
})

it("compat 0.1 row 8097", () => {
  expect(render("`x`{=html}{k}\n").trimEnd()).toBe("<p>x{k}</p>")
})

it("compat 0.1 row 8197", () => {
  expect(render("- {% a\n   {k=v}\n   z %} y\n").trimEnd()).toBe("<ul>\n  <li> y</li>\n</ul>")
})

it("compat 0.1 row 8198", () => {
  expect(render(":: t\n:   {% a\n     {k=v}\n     z %} y\n").trimEnd()).toBe("<dl>\n  <dt>t</dt>\n  <dd> y</dd>\n</dl>")
})

it("compat 0.1 row 8268", () => {
  expect(render("- {.x\n}\n[^m]:foo\n\n[^m]: real\n").trimEnd()).toBe("<ul>\n  <li>{.x\n}\n<a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>:foo</li>\n</ul>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>real<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})
