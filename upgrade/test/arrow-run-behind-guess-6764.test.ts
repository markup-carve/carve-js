// carve-js#6764: a guess that explains nothing keeps no arrow run from the rewrite of U-450.
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'

describe('U-450 in a document whose other source matches an unverified explanation', () => {
  it.each([
    ['a <=>\n\nb *//*{c_}*/\n', 'a ⇔\n\nb *//*{c_}*/\n'],
    ['b *//*{c_}*/\n\na <=>\n', 'b *//*{c_}*/\n\na ⇔\n'],
    ['a <=>\nb *//*{c_}*/\n', 'a ⇔\nb *//*{c_}*/\n'],
    ['a <=>\n\nx_{y}\n', 'a ⇔\n\nx_{y}\n'],
    ['a <=>\n\n[x]( y)\n', 'a ⇔\n\n[x]( y)\n'],
    // Literal text that the HTML does not show keeps its characters.
    ['a <=>\n\nx_{y}\n\n[^n]: ```txt\n  a <=> b\n  ```\n', 'a ⇔\n\nx_{y}\n\n[^n]: ```txt\n  a <=> b\n  ```\n'],
    ['é a <=>\n\nx_{y}\n\n%% a <=> b\n', 'é a ⇔\n\nx_{y}\n\n%% a <=> b\n'],
    ['a <=>\n\n[link]: /u "a ` <=> ` b"\n', 'a ⇔\n\n[link]: /u "a ` <=> ` b"\n'],
    ['a <=>\n\nx_{y}\n\n[l]: /foo!==bar\n', 'a ⇔\n\nx_{y}\n\n[l]: /foo!==bar\n'],
    ['- ```\n  x\n  ```\n\na <=>\n', '- ```\n  x\n  ```\n\na ⇔\n'],
    ['a \\` <=> \\` b\n', 'a \\` ⇔ \\` b\n'],
    ['%% `\na <=> `b`\n', '%% `\na ⇔ `b`\n'],
    ['a <=>\n\n![a <=> b](u)\n', 'a ⇔\n\n![a <=> b](u)\n'],
    ['a <=>\n\n``` js "t <=> u"\nx\n```\n', 'a ⇔\n\n``` js "t <=> u"\nx\n```\n'],
    ['| a `<=>` | z <=> |\n+ é <=> *q <=>* | y |\n', '| a `<=>` | z ⇔ |\n+ é ⇔ *q ⇔* | y |\n'],
    // The key of a reference, and an attribute behind it, are no prose.
    ['<=> [x][a <=> b] ![y][a <=> b]\n\n[a <=> b]: /u\n', '⇔ [x][a <=> b] ![y][a <=> b]\n\n[a <=> b]: /u\n'],
    ['a <=>\n\n![`x <=> y`][]\n\n[`x <=> y`]: /u\n', 'a ⇔\n\n![`x <=> y`][]\n\n[`x <=> y`]: /u\n'],
    ['a <=>\n\nx_{y}\n\n[^n]: [a `x <=> y` b <=>][]\n\n[a `x <=> y` b <=>]: /u\n',
      'a ⇔\n\nx_{y}\n\n[^n]: [a `x <=> y` b ⇔][a `x <=> y` b <=>]\n\n[a `x <=> y` b <=>]: /u\n'],
    ['a <=>\n\n[^n]: [x][k]{data-x="a ` <=> ` b"}\n\n[k]: /u\n', 'a ⇔\n\n[^n]: [x][k]{data-x="a ` <=> ` b"}\n\n[k]: /u\n'],
    ['```\nx\n```\n^ a <=> b\n', '```\nx\n```\n^ a ⇔ b\n'],
    // `inline-6944c61ff846` of the upgrade replay.
    ['Canonical: <-- --> <--> and <== ==> <=>\n\nRemoved, now text: <- -> <->\nb *//*{c_}*/\n\n\n'
      + 'Not an arrow: key => value stays literal, and p <= q is a comparison.\n',
    'Canonical: <-- --> <--> and <== ==> ⇔\n\nRemoved, now text: <- -> <->\nb *//*{c_}*/\n\n\n'
      + 'Not an arrow: key => value stays literal, and p <= q is a comparison.\n'],
  ])('upgrades %j', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.records.map((record) => record.entry)).toEqual(['U-450'])
  })
})
