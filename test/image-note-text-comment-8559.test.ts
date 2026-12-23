// C2-I-074 with C2-I-024 and C2-I-089: percent signs behind a note that is text belong to the alt text of the image
// that forms around them (carve#8559).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'

describe('percent signs behind an unclosed note in the alt text of an image', () => {
  it.each([
    ['^[![[^] %% ](u)', '<p>^[<img src="u" alt="[^] %% "></p>'],
    ['^[[![[^](u) %% hidden ](u)', '<p>^[[<img src="u" alt="[^"></p>'],
    ['^[![[^] %% ](u)\n^[[![[^](u) %% hidden ](u)',
      '<p>^[<img src="u" alt="[^] %% ">\n^[[<img src="u" alt="[^"></p>'],
    ['^[![[^] %% ]', '<p>^[![[^]</p>'],
  ])('renders %j', (source, html) => {
    expect(render(source)).toBe(html)
  })
})
