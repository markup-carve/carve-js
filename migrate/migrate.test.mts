import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parse, treesEqual, validateLayout, validateTree, write } from '../src/index.ts'
import { migrateTree } from './index.ts'

describe('stored tree migration', () => {
  it('C2-A-176 upgrades a bare 1.x paragraph and validates it', () => {
    const old = { type: 'document', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hi' }] }] }
    const result = migrateTree(old)
    assert.equal(result.tree.astVersion, '3.0')
    assert.equal(treesEqual(result.tree, parse('Hi')), true)
    assert.doesNotThrow(() => validateTree(result.tree))
  })

  it('C2-A-179 upgrades lists and task marks from an envelope', () => {
    const old = { astVersion: '1.2', document: { type: 'document', children: [{ type: 'list', ordered: false,
      tight: true, items: [{ type: 'list_item', checked: true, taskState: 'x', children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'done' }] },
      ] }] }] } }
    const result = migrateTree(old)
    const list = result.tree.children[0]
    assert.equal(list?.type, 'list')
    if (list?.type === 'list') {
      assert.deepEqual(list.marker, { kind: 'bullet', char: '-' })
      assert.equal(list.spacing, 'tight')
      assert.deepEqual(list.children[0]?.task, { mark: 'x' })
    }
  })

  it('C2-A-178 groups flat table rows and wraps cell text', () => {
    const old = { type: 'document', children: [{ type: 'table', rows: [{ type: 'table_row', cells: [
      { type: 'table_cell', header: true, children: [{ type: 'text', value: 'Head' }] },
    ] }, { type: 'table_row', cells: [
      { type: 'table_cell', header: false, children: [{ type: 'text', value: 'Body' }] },
    ] }] }] }
    const result = migrateTree(old)
    const table = result.tree.children[0]
    assert.equal(table?.type, 'table')
    if (table?.type === 'table') {
      assert.equal(table.columns.length, 1)
      assert.deepEqual(table.children.map((child) => child.type), ['table_head', 'table_body'])
    }
    assert.equal(treesEqual(result.tree, parse('|= Head |\n| Body |')), true)
  })

  it('C2-A-178 renames retired draft fields and keeps reference spelling in layout', () => {
    const old = { type: 'document', astVersion: '2.0', children: [
      { type: 'link_reference_definition', key: 'a', namespace: 'link', href: '/u', title: 'Tip' },
      { type: 'paragraph', children: [{ type: 'link', key: 'a', namespace: 'link', form: 'collapsed', rawRef: '[a][]',
        children: [{ type: 'text', value: 'a' }] }] },
    ] }
    const result = migrateTree(old)
    const definition = result.tree.children[0]
    assert.equal(definition?.type === 'link_reference_definition' ? definition.tooltip : undefined, 'Tip')
    const paragraph = result.tree.children[1]
    assert.equal(paragraph?.type === 'paragraph' && paragraph.children[0]?.type === 'link' ?
      paragraph.children[0].refForm : undefined, 'collapsed')
    assert.equal(result.layout.nodes.find((entry) => entry.path === '/children/1/children/0')?.rawRef, '[a][]')
  })

  it('C2-A-230 returns an already valid 3.0 tree by identity', () => {
    const document = parse('Hi')
    assert.equal(migrateTree(document).tree, document)
  })

  it('C2-A-229 moves a contract 2 identity to the core id field, once', () => {
    const old = { type: 'document', astVersion: '2.0',
      extensions: [{ name: 'carve.identity', version: '1', required: false, slots: [] }],
      children: [{ type: 'paragraph', data: { 'carve.identity': { id: 'p-17' } },
        children: [{ type: 'text', value: 'First.' }] }] }
    const expected = { type: 'document', astVersion: '3.0',
      children: [{ type: 'paragraph', id: 'p-17', children: [{ type: 'text', value: 'First.' }] }] }
    const result = migrateTree(JSON.stringify(old))
    assert.deepEqual(result.tree, expected)
    assert.deepEqual(result.diagnostics, [])
    const again = migrateTree(result.tree)
    assert.equal(again.tree, result.tree)
    assert.deepEqual(again.diagnostics, [])
  })

  it('C2-A-229 drops the identity declaration of an envelope and keeps the others', () => {
    const note = { name: 'org.example.note', version: '1', required: false, slots: [] }
    const input = { astVersion: '2.0',
      extensions: [{ name: 'carve.identity', version: '1', required: false, slots: [] }, note],
      document: { type: 'document', astVersion: '2.0', children: [{ type: 'paragraph',
        data: { 'carve.identity': { id: 'a' }, 'org.example.note': 1 }, children: [{ type: 'text', value: 'x' }] }] } }
    const result = migrateTree(input)
    assert.equal(result.envelope?.astVersion, '3.0')
    assert.deepEqual(result.envelope?.extensions, [note])
    assert.equal(result.tree.children[0]?.id, 'a')
    assert.deepEqual(result.tree.children[0]?.data, { 'org.example.note': 1 })
    assert.deepEqual(result.diagnostics, [])
  })

  it('C2-A-229 moves an identity inside a citation locator', () => {
    const old = { type: 'document', astVersion: '2.0',
      extensions: [{ name: 'carve.identity', version: '1', required: false, slots: [] }],
      children: [{ type: 'paragraph', children: [{ type: 'citation_group', raw: 'x', children: [{ type: 'citation',
        key: 'a', namespace: 'citation', locator: { label: 'page',
          children: [{ type: 'text', value: '4', data: { 'carve.identity': { id: 'loc' } } }] } }] }] }] }
    const result = migrateTree(old)
    const locator = JSON.stringify(result.tree)
    assert.ok(locator.includes('{"type":"text","value":"4","id":"loc"}'), locator)
    assert.deepEqual(result.diagnostics, [])
  })

  it('C2-A-018 refuses an invalid 3.0 tree instead of migrating it', () => {
    const duplicate = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', id: 'x', children: [] }, { type: 'paragraph', id: 'x', children: [] }] }
    assert.throws(() => migrateTree(duplicate), /duplicate node id/)
  })

  it('C2-A-180 writes a migrated tree with source layout', () => {
    const source = 'Hello *world*\n'
    const old = { type: 'document', children: [{ type: 'paragraph', children: [
      { type: 'text', value: 'Hello ' }, { type: 'strong', children: [{ type: 'text', value: 'world' }] },
    ] }] }
    const result = migrateTree(old, { source })
    assert.equal(write(result.tree, { layout: result.layout }), source)
  })

  it('C2-A-178 moves a cell wrap into the layout record', () => {
    const old = { type: 'document', children: [{ type: 'table', rows: [{ type: 'table_row', cells: [
      { type: 'table_cell', header: false, children: [
        { type: 'text', value: 'a' }, { type: 'cell_wrap', line: 1 }, { type: 'text', value: 'b' },
      ] },
    ] }] }] }
    const result = migrateTree(old)
    assert.doesNotThrow(() => validateLayout(result.layout))
    assert.deepEqual(result.layout.nodes.find((entry) => entry.wraps !== undefined)?.wraps, [
      { line: 1, path: '/children/0/children/0/children/0/children/0/children/0/children/0', offset: 2 },
    ])
  })

  it('C2-A-178 decodes include options and retired citation fields', () => {
    const old = { type: 'document', astVersion: '0.2', children: [
      { type: 'include', path: 'chapter.crv', options: [['shift', '2'], ['code', ''], ['cols', 'name,price']] },
      { type: 'paragraph', children: [{ type: 'citation_group', raw: '[@a]', items: [
        { type: 'citation', key: 'a', suppressAuthor: true, locatorLabel: 'page', locatorValue: '7' },
      ] }] },
    ] }
    const result = migrateTree(old)
    assert.equal(result.tree.children[0]?.type, 'include')
    if (result.tree.children[0]?.type === 'include') {
      assert.deepEqual(result.tree.children[0].options, { shift: 2, code: true, cols: ['name', 'price'] })
    }
    assert.equal(result.tree.children[1]?.type, 'paragraph')
    if (result.tree.children[1]?.type === 'paragraph') {
      const group = result.tree.children[1].children[0]
      assert.equal(group?.type, 'citation_group')
      if (group?.type === 'citation_group') assert.equal(group.children[0]?.mode, 'suppress-author')
    }
  })

  it('C2-A-177 migrates ruby pairs and drops stored task status', () => {
    const old = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [{ type: 'ruby', pairs: [{ type: 'rubyPair',
        base: [{ type: 'text', value: '字' }], annotation: [{ type: 'text', value: 'ji' }],
      }] }] },
      { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
        { type: 'list_item', task: { mark: 'x', status: 'cancelled' }, children: [] },
      ] },
    ] }
    const result = migrateTree(old)
    const paragraph = result.tree.children[0]
    assert.equal(paragraph?.type, 'paragraph')
    if (paragraph?.type === 'paragraph') {
      const ruby = paragraph.children[0]
      assert.equal(ruby?.type, 'ruby')
      if (ruby?.type === 'ruby') assert.equal(ruby.pairs[0]?.type, 'ruby_pair')
    }
    const list = result.tree.children[1]
    assert.equal(list?.type, 'list')
    if (list?.type === 'list') assert.deepEqual(list.children[0]?.task, { mark: 'x' })
  })

  it('T-051, C2-A-082: a stored figure of a code block keeps its comments as siblings after the block, which takes the caption', () => {
    const cap = { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'L' }] }] }
    const old = { type: 'document', astVersion: '2.0', children: [{ type: 'figure', kind: 'listing',
      children: [{ type: 'code_block', value: 'x\n', syntax: 'js' }, { type: 'comment', form: 'line', value: 'c' }], caption: cap }] }
    const result = migrateTree(old)
    assert.equal(treesEqual(result.tree, parse('```js\nx\n```\n%% c\n^ L')), true)
  })

  it('C2-B-174, C2-B-173: a 0.1 row span from the body into the foot leaves the mark as the text of the foot cell', () => {
    const old = { type: 'document', children: [{ type: 'table', attrs: { keyValues: { 'footer-rows': '1' }, order: ['footer-rows'] },
      rows: [
        { type: 'table_row', cells: [{ type: 'table_cell', header: false, children: [{ type: 'text', value: 'a' }], rowspan: 2 }] },
        { type: 'table_row', cells: [{ type: 'table_cell', header: false, children: [], span: 'rowspan' }] },
      ],
      rowGroups: { headRows: 0, bodies: [{ headRows: 0, bodyRows: 1 }], footRows: 1 } }] }
    const result = migrateTree(old)
    assert.equal(treesEqual(result.tree, parse('{footer-rows=1}\n| a |\n| ^ |')), true)
  })

  it('T-051, C2-B-138: the comments of a stored figure of an image or a quote are lines of its open paragraph, as a parse gives', () => {
    const cap = { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'c' }] }] }
    const comment = { type: 'comment', form: 'line', value: 'x' }
    const image = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'u', alt: 'a' }] }
    const quote = { type: 'block_quote', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'q' }] }] }
    for (const [inner, source] of [[image, '![a](u)\n%% x\n^ c'], [quote, '> q\n%% x\n^ c']] as const) {
      const old = { type: 'document', astVersion: '2.0', children: [{ type: 'figure', children: [inner, comment], caption: cap }] }
      assert.equal(treesEqual(migrateTree(old).tree, parse(source)), true, source)
    }
  })

  it('C2-A-178, C2-A-082: the short caption of a figure and the locator of a citation are migrated like any node list', () => {
    const escaped = [{ type: 'escaped_text', value: '*' }]
    const figure = migrateTree({ type: 'document', astVersion: '1.2', children: [{ type: 'figure', caption: [{ type: 'text', value: 'C' }],
      shortCaption: escaped, children: [{ type: 'code_block', content: 'x\n' }] }] })
    const block = figure.tree.children[0]
    assert.equal(block?.type, 'code_block')
    if (block?.type === 'code_block') assert.deepEqual(block.caption?.short, [{ type: 'text', value: '*' }])
    const cited = migrateTree({ type: 'document', astVersion: '1.2', children: [{ type: 'paragraph', children: [
      { type: 'citation_group', raw: '[@a]', items: [{ type: 'citation', key: 'a', locatorLabel: 'page', locatorValue: escaped }] }] }] })
    const group = cited.tree.children[0]?.type === 'paragraph' ? cited.tree.children[0].children[0] : undefined
    const citation = group?.type === 'citation_group' ? group.children[0] : undefined
    assert.deepEqual(citation?.type === 'citation' ? citation.locator : undefined, { label: 'page', children: [{ type: 'text', value: '*' }] })
  })

  it('refuses an include option named like an inherited name as any other unknown option', () => {
    for (const name of ['other', 'constructor', 'toString', '__proto__']) {
      const old = { type: 'document', children: [{ type: 'include', path: 'a.crv', options: [[name, 'x'], ['shift', '1']] }] }
      assert.throws(() => migrateTree(old), new RegExp(`/options/${name}: not an include option`, 'u'))
    }
  })
})
