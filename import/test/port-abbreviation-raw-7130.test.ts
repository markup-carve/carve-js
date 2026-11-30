import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('authored HTML the 0.1 bridge kept raw in GFM abbreviation expansions (carve#7130)', () => {
  // carve-php 0.1.18 MarkdownToCarve::convert().
  it.each([
    ['x <small>y</small> ~~s~~', 'x `<small>`{=html}y`</small>`{=html} ~s~'],
    ['<div>x</div>', '`<div>`{=html}x`</div>`{=html}'],
    ['<p>x</p>', '`<p>`{=html}x`</p>`{=html}'],
    ['<script>x</script> ~~s~~', '`<script>`{=html}x`</script>`{=html} ~s~'],
    ['x <span>y</span>', 'x `<span>`{=html}y`</span>`{=html}'],
    ['x <a href="u">y</a>', 'x `<a href="u">`{=html}y`</a>`{=html}'],
    ['<b class="c">y</b> ~~z~~', '`<b class="c">`{=html}y`</b>`{=html} ~z~'],
    ['<strike>y</strike> ~~z~~', '`<strike>`{=html}y`</strike>`{=html} ~z~'],
    ['x <?pi y?> <![CDATA[z]]>', 'x `<?pi y?>`{=html} `<![CDATA[z]]>`{=html}'],
    ['<B>y</B> <del>z</del>', '*y* ~z~'],
    ['<b>x</b >', '`<b>`{=html}x`</b >`{=html}'],
    ['<del>x</del > ~~s~~', '`<del>`{=html}x`</del >`{=html} ~s~'],
    ['<b>x<i>y</b></i>', '`<b>`{=html}x`<i>`{=html}y`</b>`{=html}`</i>`{=html}'],
    ['<b>y ~~s~~', '`<b>`{=html}y ~s~'],
    ['<b><b>y</b>', '`<b>`{=html}*y*'],
    ['x &#xE500; <span>z</span>', 'x \uE500 `<span>`{=html}z`</span>`{=html}'],
    ['<del><b><s>x</s></b></del> <del>~~y~~</del>', '`<del>`{=html}*~x~*`</del>`{=html} ~~y~~'],
    ['<code>~~x~~</code> <script><b>y</b></script>', '`<code>`{=html}~x~`</code>`{=html} `<script>`{=html}*y*`</script>`{=html}'],
    ['[x](u) <a href="u">y</a>', '[x](u) `<a href="u">`{=html}y`</a>`{=html}'],
    ['![m](i.png) <img src="i.png" alt="m" />', '![m](i.png) `<img src="i.png" alt="m" />`{=html}'],
  ])('writes %j as the released importer did', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
  })
})
