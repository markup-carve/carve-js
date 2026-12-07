import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it('C2-H-174: textless task items use a nonempty localized fallback', () => {
  expect(render('- [x] %% hidden')).toContain('checked disabled aria-label="Task"')
  expect(render('- [x] %% hidden', { labels: { task: 'Aufgabe' } })).toContain('checked disabled aria-label="Aufgabe"')
  expect(render('- [x] %% hidden', { labels: { task: '   ' } })).toContain('checked disabled aria-label="Task"')
  expect(render('- [x] %% hidden', { labels: { task: '  Arbeit  ' } })).toContain('checked disabled aria-label="  Arbeit  "')
  expect(render('- [ ] ::: |\n      a\n  :::', { labels: { task: 'Aufgabe' } })).toContain('disabled aria-label="a"')
  expect(render('- [ ] ::: note\n  ![Map](map.png)\n  :::')).toContain('disabled aria-label="Map"')
  expect(render('- [ ] ::: note\n  [Guide](/guide)\n  :::')).toContain('disabled aria-label="Guide"')
  expect(render('- [ ] ![](x.png)\n  ^ Diagram')).toContain('disabled aria-label="Diagram"')
  expect(render('- [ ] :: Term')).toContain('disabled aria-label="Term"')
  expect(render('- [ ] > ![](x.png)\n  > ^ Diagram')).toContain('disabled aria-label="Diagram"')
  expect(render('- [ ] ::: note "Warn"\n  %%% hidden\n  :::')).toContain('disabled aria-label="Warn"')
})

it('C2-H-174: extension slots follow declaration order in a task name', () => {
  const tree = {
    type: 'document' as const, astVersion: '3.0',
    extensions: [{ name: 'demo.widget', version: '1', required: false, slots: ['first', 'second'] }],
    children: [{ type: 'list' as const, marker: { kind: 'bullet' as const, char: '-' as const }, spacing: 'tight' as const,
      children: [{ type: 'list_item' as const, task: { mark: ' ' as const }, children: [{
        type: 'block_extension' as const, name: 'demo.widget', version: '1', children: [], fallback: [],
        slots: { second: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'Second' }] }],
          first: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'First' }] }] },
      }] }],
    }],
  }
  expect(render(tree)).toContain('aria-label="First Second"')
})

it('C2-H-174: an image long description supplies text to a textless task', () => {
  const tree = {
    type: 'document' as const, astVersion: '3.0',
    children: [{ type: 'list' as const, marker: { kind: 'bullet' as const, char: '-' as const }, spacing: 'tight' as const,
      children: [{ type: 'list_item' as const, task: { mark: ' ' as const }, children: [{
        type: 'paragraph' as const,
        children: [{ type: 'image' as const, src: 'map.png', alt: '',
          longDescription: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'Map details' }] }] }],
      }] }],
    }],
  }
  expect(render(tree)).toContain('aria-label="Map details"')
})
