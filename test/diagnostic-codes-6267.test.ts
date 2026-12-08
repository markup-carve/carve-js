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
    expect(refusal(() => decodeTree('{')).reason).toBe('json-syntax')
    expect(refusal(() => validateTree({})).reason).toBe('tree-root')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '3.0' })).reason).toBe('tree-root-field')
    expect(refusal(() => validateTree({ type: 'document', children: [] })).reason).toBe('tree-root-field')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '3.0', children: [], other: 1 })).reason)
      .toBe('tree-unknown-field')
    expect(refusal(() => validateTree({ type: 'document', astVersion: '3.0', children: [null] })).reason).toBe('tree-node-type')
    expect(refusal(() => decodeTree('{"type":"document","astVersion":"3.0","children":[],"n":9007199254740993}')).reason)
      .toBe('json-number')
  })

  it('keeps emitted codes in the generated catalog', () => {
    const diagnostics = parseWithDiagnostics('```  b\nx\n```\n').diagnostics
    expect(diagnostics.length).toBeGreaterThan(0)
    for (const diagnostic of diagnostics) expect(DIAGNOSTIC_CODES).toContain(diagnostic.code)
  })
})
