import { expect, it } from 'vitest'
import { render, format } from '../src/index.js'

// Exact outputs shared by 0.1.17 and 0.2 for dynamic fixture inputs.

it('compat 0.1 bracket 160 HTML', () => {
  const source = "a [t[x][r\\[n]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r\\[n]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r\\[n]]](/u) b</p>")
})

it('compat 0.1 bracket 160 format', () => {
  const source = "a [t[x][r\\[n]]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r\\[n]]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]]](/u) b\n")
})

it('compat 0.1 bracket 161 HTML', () => {
  const source = "a [t[x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<a href=\"/v\">x</a>]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t<a href=\"/v\">x</a>]](/u) b</p>")
})

it('compat 0.1 bracket 161 format', () => {
  const source = "a [t[x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t[x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 162 HTML', () => {
  const source = "a [t[x][r\\[n]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r\\[n]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r\\[n]]]{.x} b</p>")
})

it('compat 0.1 bracket 162 format', () => {
  const source = "a [t[x][r\\[n]]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r\\[n]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]]]{.x} b\n")
})

it('compat 0.1 bracket 163 HTML', () => {
  const source = "a [t[x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<a href=\"/v\">x</a>]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t<a href=\"/v\">x</a>]]{.x} b</p>")
})

it('compat 0.1 bracket 163 format', () => {
  const source = "a [t[x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t[x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 164 HTML', () => {
  const source = "a ^[t[x][r\\[n]]] b\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t[x][r\\[n]<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t[x][r\\[n]<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 164 format', () => {
  const source = "a ^[t[x][r\\[n]]] b\n"
  expect(format(source)).toBe("a ^[t[x][r\\[n]]] b\n")
  expect(format(format(source))).toBe("a ^[t[x][r\\[n]]] b\n")
})

it('compat 0.1 bracket 165 HTML', () => {
  const source = "a ^[t[x][r\\[n]]] b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<a href=\"/v\">x</a><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<a href=\"/v\">x</a><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 165 format', () => {
  const source = "a ^[t[x][r\\[n]]] b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a ^[t[x][r\\[n]]] b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a ^[t[x][r\\[n]]] b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 168 HTML', () => {
  const source = "a [t![x][r\\[n]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r\\[n]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r\\[n]]](/u) b</p>")
})

it('compat 0.1 bracket 168 format', () => {
  const source = "a [t![x][r\\[n]]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r\\[n]]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]]](/u) b\n")
})

it('compat 0.1 bracket 169 HTML', () => {
  const source = "a [t![x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<img src=\"/v\" alt=\"x\">]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t<img src=\"/v\" alt=\"x\">]](/u) b</p>")
})

it('compat 0.1 bracket 169 format', () => {
  const source = "a [t![x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t![x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]]](/u) b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 170 HTML', () => {
  const source = "a [t![x][r\\[n]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r\\[n]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r\\[n]]]{.x} b</p>")
})

it('compat 0.1 bracket 170 format', () => {
  const source = "a [t![x][r\\[n]]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r\\[n]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]]]{.x} b\n")
})

it('compat 0.1 bracket 171 HTML', () => {
  const source = "a [t![x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<img src=\"/v\" alt=\"x\">]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t<img src=\"/v\" alt=\"x\">]]{.x} b</p>")
})

it('compat 0.1 bracket 171 format', () => {
  const source = "a [t![x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t![x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]]]{.x} b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 172 HTML', () => {
  const source = "a ^[t![x][r\\[n]]] b\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t![x][r\\[n]<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t![x][r\\[n]<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 172 format', () => {
  const source = "a ^[t![x][r\\[n]]] b\n"
  expect(format(source)).toBe("a ^[t![x][r\\[n]]] b\n")
  expect(format(format(source))).toBe("a ^[t![x][r\\[n]]] b\n")
})

it('compat 0.1 bracket 173 HTML', () => {
  const source = "a ^[t![x][r\\[n]]] b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<img src=\"/v\" alt=\"x\"><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<img src=\"/v\" alt=\"x\"><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 173 format', () => {
  const source = "a ^[t![x][r\\[n]]] b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a ^[t![x][r\\[n]]] b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a ^[t![x][r\\[n]]] b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 176 HTML', () => {
  const source = "a [t[x][r\\[n]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r\\[n]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r\\[n]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 176 format', () => {
  const source = "a [t[x][r\\[n]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r\\[n]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 177 HTML', () => {
  const source = "a [t[x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<a href=\"/v\" class=\"x\">x</a>]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t<a href=\"/v\" class=\"x\">x</a>]](/u) b</p>")
})

it('compat 0.1 bracket 177 format', () => {
  const source = "a [t[x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t[x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 178 HTML', () => {
  const source = "a [t[x][r\\[n]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r\\[n]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r\\[n]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 178 format', () => {
  const source = "a [t[x][r\\[n]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r\\[n]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 179 HTML', () => {
  const source = "a [t[x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<a href=\"/v\" class=\"x\">x</a>]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t<a href=\"/v\" class=\"x\">x</a>]]{.x} b</p>")
})

it('compat 0.1 bracket 179 format', () => {
  const source = "a [t[x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t[x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t[x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 180 HTML', () => {
  const source = "a ^[t[x][r\\[n]{.x}]] b\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t[x][r\\[n]{.x}<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t[x][r\\[n]{.x}<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 180 format', () => {
  const source = "a ^[t[x][r\\[n]{.x}]] b\n"
  expect(format(source)).toBe("a ^[t[x][r\\[n]{.x}]] b\n")
  expect(format(format(source))).toBe("a ^[t[x][r\\[n]{.x}]] b\n")
})

it('compat 0.1 bracket 181 HTML', () => {
  const source = "a ^[t[x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<a href=\"/v\" class=\"x\">x</a><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<a href=\"/v\" class=\"x\">x</a><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 181 format', () => {
  const source = "a ^[t[x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a ^[t[x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a ^[t[x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 184 HTML', () => {
  const source = "a [t![x][r\\[n]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r\\[n]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r\\[n]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 184 format', () => {
  const source = "a [t![x][r\\[n]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r\\[n]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 185 HTML', () => {
  const source = "a [t![x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<img src=\"/v\" alt=\"x\" class=\"x\">]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t<img src=\"/v\" alt=\"x\" class=\"x\">]](/u) b</p>")
})

it('compat 0.1 bracket 185 format', () => {
  const source = "a [t![x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t![x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]{.x}]](/u) b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 186 HTML', () => {
  const source = "a [t![x][r\\[n]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r\\[n]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r\\[n]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 186 format', () => {
  const source = "a [t![x][r\\[n]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r\\[n]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 187 HTML', () => {
  const source = "a [t![x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a [t<img src=\"/v\" alt=\"x\" class=\"x\">]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t<img src=\"/v\" alt=\"x\" class=\"x\">]]{.x} b</p>")
})

it('compat 0.1 bracket 187 format', () => {
  const source = "a [t![x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a [t![x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a [t![x][r\\[n]{.x}]]{.x} b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 188 HTML', () => {
  const source = "a ^[t![x][r\\[n]{.x}]] b\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t![x][r\\[n]{.x}<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t![x][r\\[n]{.x}<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 188 format', () => {
  const source = "a ^[t![x][r\\[n]{.x}]] b\n"
  expect(format(source)).toBe("a ^[t![x][r\\[n]{.x}]] b\n")
  expect(format(format(source))).toBe("a ^[t![x][r\\[n]{.x}]] b\n")
})

it('compat 0.1 bracket 189 HTML', () => {
  const source = "a ^[t![x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n"
  expect(render(source)).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<img src=\"/v\" alt=\"x\" class=\"x\"><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
  expect(render(format(source))).toBe("<p>a <a id=\"fnref1\" href=\"#fn1\" role=\"doc-noteref\"><sup>1</sup></a>] b</p>\n<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\">\n      <p>t<img src=\"/v\" alt=\"x\" class=\"x\"><a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>")
})

it('compat 0.1 bracket 189 format', () => {
  const source = "a ^[t![x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n"
  expect(format(source)).toBe("a ^[t![x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n")
  expect(format(format(source))).toBe("a ^[t![x][r\\[n]{.x}]] b\n\n[r\\[n]: /v\n")
})

it('compat 0.1 bracket 240 HTML', () => {
  const source = "a [t[x][r[n[m]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r[n[m]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r[n[m]]](/u) b</p>")
})

it('compat 0.1 bracket 240 format', () => {
  const source = "a [t[x][r[n[m]]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r[n[m]]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r[n[m]]](/u) b\n")
})

it('compat 0.1 bracket 242 HTML', () => {
  const source = "a [t[x][r[n[m]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r[n[m]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r[n[m]]]{.x} b</p>")
})

it('compat 0.1 bracket 242 format', () => {
  const source = "a [t[x][r[n[m]]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r[n[m]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r[n[m]]]{.x} b\n")
})

it('compat 0.1 bracket 248 HTML', () => {
  const source = "a [t![x][r[n[m]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r[n[m]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r[n[m]]](/u) b</p>")
})

it('compat 0.1 bracket 248 format', () => {
  const source = "a [t![x][r[n[m]]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r[n[m]]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r[n[m]]](/u) b\n")
})

it('compat 0.1 bracket 250 HTML', () => {
  const source = "a [t![x][r[n[m]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r[n[m]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r[n[m]]]{.x} b</p>")
})

it('compat 0.1 bracket 250 format', () => {
  const source = "a [t![x][r[n[m]]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r[n[m]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r[n[m]]]{.x} b\n")
})

it('compat 0.1 bracket 256 HTML', () => {
  const source = "a [t[x][r[n[m]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r[n[m]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r[n[m]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 256 format', () => {
  const source = "a [t[x][r[n[m]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r[n[m]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r[n[m]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 258 HTML', () => {
  const source = "a [t[x][r[n[m]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r[n[m]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r[n[m]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 258 format', () => {
  const source = "a [t[x][r[n[m]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r[n[m]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r[n[m]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 264 HTML', () => {
  const source = "a [t![x][r[n[m]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r[n[m]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r[n[m]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 264 format', () => {
  const source = "a [t![x][r[n[m]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r[n[m]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r[n[m]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 266 HTML', () => {
  const source = "a [t![x][r[n[m]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r[n[m]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r[n[m]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 266 format', () => {
  const source = "a [t![x][r[n[m]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r[n[m]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r[n[m]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 320 HTML', () => {
  const source = "a [t[x][r`[n]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r`[n]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r`[n]]](/u) b</p>")
})

it('compat 0.1 bracket 320 format', () => {
  const source = "a [t[x][r`[n]]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r`[n]]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r`[n]]](/u) b\n")
})

it('compat 0.1 bracket 322 HTML', () => {
  const source = "a [t[x][r`[n]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r`[n]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r`[n]]]{.x} b</p>")
})

it('compat 0.1 bracket 322 format', () => {
  const source = "a [t[x][r`[n]]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r`[n]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r`[n]]]{.x} b\n")
})

it('compat 0.1 bracket 328 HTML', () => {
  const source = "a [t![x][r`[n]]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r`[n]]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r`[n]]](/u) b</p>")
})

it('compat 0.1 bracket 328 format', () => {
  const source = "a [t![x][r`[n]]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r`[n]]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r`[n]]](/u) b\n")
})

it('compat 0.1 bracket 330 HTML', () => {
  const source = "a [t![x][r`[n]]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r`[n]]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r`[n]]]{.x} b</p>")
})

it('compat 0.1 bracket 330 format', () => {
  const source = "a [t![x][r`[n]]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r`[n]]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r`[n]]]{.x} b\n")
})

it('compat 0.1 bracket 336 HTML', () => {
  const source = "a [t[x][r`[n]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t[x][r`[n]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r`[n]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 336 format', () => {
  const source = "a [t[x][r`[n]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t[x][r`[n]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t[x][r`[n]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 338 HTML', () => {
  const source = "a [t[x][r`[n]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t[x][r`[n]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t[x][r`[n]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 338 format', () => {
  const source = "a [t[x][r`[n]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t[x][r`[n]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t[x][r`[n]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 344 HTML', () => {
  const source = "a [t![x][r`[n]{.x}]](/u) b\n"
  expect(render(source)).toBe("<p>a [t![x][r`[n]{.x}]](/u) b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r`[n]{.x}]](/u) b</p>")
})

it('compat 0.1 bracket 344 format', () => {
  const source = "a [t![x][r`[n]{.x}]](/u) b\n"
  expect(format(source)).toBe("a [t![x][r`[n]{.x}]](/u) b\n")
  expect(format(format(source))).toBe("a [t![x][r`[n]{.x}]](/u) b\n")
})

it('compat 0.1 bracket 346 HTML', () => {
  const source = "a [t![x][r`[n]{.x}]]{.x} b\n"
  expect(render(source)).toBe("<p>a [t![x][r`[n]{.x}]]{.x} b</p>")
  expect(render(format(source))).toBe("<p>a [t![x][r`[n]{.x}]]{.x} b</p>")
})

it('compat 0.1 bracket 346 format', () => {
  const source = "a [t![x][r`[n]{.x}]]{.x} b\n"
  expect(format(source)).toBe("a [t![x][r`[n]{.x}]]{.x} b\n")
  expect(format(format(source))).toBe("a [t![x][r`[n]{.x}]]{.x} b\n")
})

it('compat 0.1 bracket 641 HTML', () => {
  const source = "[t\\[ [a`]`][r]](/u)\n\n[r]: /v\n"
  expect(render(source)).toBe("<p><a href=\"/u\">t[ a<code>]</code></a></p>")
  expect(render(format(source))).toBe("<p><a href=\"/u\">t[ a<code>]</code></a></p>")
})

it('compat 0.1 bracket 641 format', () => {
  const source = "[t\\[ [a`]`][r]](/u)\n\n[r]: /v\n"
  expect(format(source)).toBe("[t\\[ [a`]`][r]](/u)\n\n[r]: /v\n")
  expect(format(format(source))).toBe("[t\\[ [a`]`][r]](/u)\n\n[r]: /v\n")
})

it('compat 0.1 bracket 646 HTML', () => {
  const source = "[t [x][r\n%% [\nn] \\] u](/u)\n"
  expect(render(source)).toBe("<p><a href=\"/u\">t [x][r\nn] ] u</a></p>")
  expect(render(format(source))).toBe("<p><a href=\"/u\">t [x][r\nn] ] u</a></p>")
})

it('compat 0.1 bracket 646 format', () => {
  const source = "[t [x][r\n%% [\nn] \\] u](/u)\n"
  expect(format(source)).toBe("[t [x][r\n%% [\nn] \\] u](/u)\n")
  expect(format(format(source))).toBe("[t [x][r\n%% [\nn] \\] u](/u)\n")
})

it('compat 0.1 bracket 647 HTML', () => {
  const source = "[t [x][r\n%% ]\nn] \\] u](/u)\n"
  expect(render(source)).toBe("<p><a href=\"/u\">t [x][r\nn] ] u</a></p>")
  expect(render(format(source))).toBe("<p><a href=\"/u\">t [x][r\nn] ] u</a></p>")
})

it('compat 0.1 bracket 647 format', () => {
  const source = "[t [x][r\n%% ]\nn] \\] u](/u)\n"
  expect(format(source)).toBe("[t [x][r\n%% ]\nn] \\] u](/u)\n")
  expect(format(format(source))).toBe("[t [x][r\n%% ]\nn] \\] u](/u)\n")
})

it('compat 0.1 bracket 656 HTML', () => {
  const source = "[t \\] [x][r]{#i} u](/u)\n"
  expect(render(source)).toBe("<p><a href=\"/u\">t ] [x][r]{#i} u</a></p>")
  expect(render(format(source))).toBe("<p><a href=\"/u\">t ] [x][r]{#i} u</a></p>")
})

it('compat 0.1 bracket 656 format', () => {
  const source = "[t \\] [x][r]{#i} u](/u)\n"
  expect(format(source)).toBe("[t \\] [x][r]{#i} u](/u)\n")
  expect(format(format(source))).toBe("[t \\] [x][r]{#i} u](/u)\n")
})

it('compat 0.1 bracket 657 HTML', () => {
  const source = "[t \\] [x][r]{#i} u](/u)\n\n[r]: /v\n"
  expect(render(source)).toBe("<p><a href=\"/u\">t ] x u</a></p>")
  expect(render(format(source))).toBe("<p><a href=\"/u\">t ] x u</a></p>")
})

it('compat 0.1 bracket 657 format', () => {
  const source = "[t \\] [x][r]{#i} u](/u)\n\n[r]: /v\n"
  expect(format(source)).toBe("[t \\] [x][r]{#i} u](/u)\n\n[r]: /v\n")
  expect(format(format(source))).toBe("[t \\] [x][r]{#i} u](/u)\n\n[r]: /v\n")
})

it('compat 0.1 bracket 658 HTML', () => {
  const source = "see [x][r]{#i} a](note)\n"
  expect(render(source)).toBe("<p>see [x][r]{#i} a](note)</p>")
  expect(render(format(source))).toBe("<p>see [x][r]{#i} a](note)</p>")
})

it('compat 0.1 bracket 658 format', () => {
  const source = "see [x][r]{#i} a](note)\n"
  expect(format(source)).toBe("see [x][r]{#i} a](note)\n")
  expect(format(format(source))).toBe("see [x][r]{#i} a](note)\n")
})

it('compat 0.1 bracket 659 HTML', () => {
  const source = "see [x][r]{#i} a](note)\n\n[r]: /v\n"
  expect(render(source)).toBe("<p>see <a href=\"/v\" id=\"i\">x</a> a](note)</p>")
  expect(render(format(source))).toBe("<p>see <a href=\"/v\" id=\"i\">x</a> a](note)</p>")
})

it('compat 0.1 bracket 659 format', () => {
  const source = "see [x][r]{#i} a](note)\n\n[r]: /v\n"
  expect(format(source)).toBe("see [x][r]{#i} a](note)\n\n[r]: /v\n")
  expect(format(format(source))).toBe("see [x][r]{#i} a](note)\n\n[r]: /v\n")
})
