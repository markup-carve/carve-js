// C2-I-074 with C2-I-024 and C2-I-089: a `%%` in an image over several lines is alt text in every pass that settles the
// notes, also where only a later line shows the image (carve-js#6780).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'

describe('an image over lines that each hold an image opener and a %%', () => {
  it.each([
    ['^[![^[[^][^] %%]\n![[^] %%](u)', '<p>^[<img src="u" alt="^[[^][^] %%]\n![[^] %%"></p>'],
    ['![^[[^][^] %%]\n![[^] %%](u)', '<p><img src="u" alt="^[[^][^] %%]\n![[^] %%"></p>'],
    ['x^[![[^[^][^] %% a]\n![[^]^[ %%]](u)', '<p>x^[<img src="u" alt="[^[^][^] %% a]\n![[^]^[ %%]"></p>'],
    ['x^[a![[^]^[ %%]\n![[^][^][^] %%](u)\n![[^b] %%]',
      '<p>x^[a<img src="u" alt="[^]^[ %%]\n![[^][^][^] %%">\n![[^b]</p>'],
    ['x^[![[^b] %%\n^[![^[[^][^] %%](u)\n[![ %%\n![[^][^] %% ](u)](u)',
      '<p>x^[![[^b]\n^[<img src="u" alt="^[[^][^] %%](u)\n[![ %%\n![[^][^] %% ](u)"></p>'],
    ['x^[[a![^[[^][^][^] %%]\na![a[^] %% ](u)]\n![[ %%](u)\n![[[^b] %%]]\na![[[^] %%]',
      '<p>x^[[a<img src="u" alt="^[[^][^][^] %%]\na![a[^] %% ">]\n![[\n![[[^b]\na![[[^]</p>'],
    // With other text for the `%%` the second line holds the image, so the first `%%` is a comment, and none forms.
    ['x^[[![^[[^][^] %%]\n![[^] %%](u)', '<p>x^[[![^[[^][^]\n![[^]</p>'],
  ])('renders %j', (source, html) => {
    expect(render(source)).toBe(html)
  })
})
