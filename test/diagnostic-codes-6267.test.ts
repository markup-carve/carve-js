import { describe, expect, it } from 'vitest'
import { CarveTreeError, decodeTree, parseWithDiagnostics, validateTree } from '../src/index.ts'
import { DIAGNOSTIC_CODES } from '../src/diagnostic-codes.ts'

function refusal(run: () => void): CarveTreeError {
  try { run() } catch (error) {
    if (error instanceof CarveTreeError) return error
    throw error
  }
  throw new Error('expected a tree refusal')
}

describe('finite public refusal and diagnostic codes', () => {
  it('classifies invalid JSON, roots, fields and inexact numbers', () => {
    expect(refusal(() => decodeTree('{')).code).toBe('json-syntax')
    expect(refusal(() => validateTree({})).code).toBe('tree-root')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '2.0' })).code).toBe('tree-root-field')
    expect(refusal(() => validateTree({ type: 'document', children: [] })).code).toBe('tree-root-field')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '2.0', children: [], other: 1 })).code)
      .toBe('tree-unknown-field')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '2.0', children: [null] })).code).toBe('tree-node-type')
    expect(refusal(() => decodeTree('{"type":"document","astVersion":"2.0","children":[],"n":9007199254740993}')).code)
      .toBe('json-number')
  })

  it('keeps emitted codes in the generated catalog', () => {
    const diagnostics = parseWithDiagnostics('```  b\nx\n```\n').diagnostics
    expect(diagnostics.length).toBeGreaterThan(0)
    for (const diagnostic of diagnostics) expect(DIAGNOSTIC_CODES).toContain(diagnostic.code)
  })
})
