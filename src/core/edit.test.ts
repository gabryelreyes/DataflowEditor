import { describe, expect, it } from 'vitest'
import { clearLayout, clearSource, setSource, writeLayout } from './edit'
import { inputKey } from './model'
import { parseSpec } from './parse'

const SPEC = `# pipeline
types:
  a:     { color: "#4fc3f7" }   # aligned by hand

nodes:
  sensor:   { produces: [a] }
  backup:   { produces: [a] }
  config:   { produces: [b] }

  combiner:
    requires:
      a: sensor        # confirmed
      b:               # open
    produces: [c]
`

const sourceOf = (text: string, node: string, type: string) =>
  parseSpec(text).graph?.sources.get(inputKey(node, type))

/** The lines that differ between two texts, as [before, after] pairs. */
function changedLines(before: string, after: string): [string, string][] {
  const a = before.split('\n')
  const b = after.split('\n')
  expect(b.length).toBe(a.length)
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line, b[i] ?? ''] as [string, string]]))
}

describe('setSource', () => {
  it('fills an open input and leaves every other character alone', () => {
    const result = setSource(SPEC, { from: 'config', to: 'combiner', type: 'b' })!
    expect(changedLines(SPEC, result)).toEqual([
      ['      b:               # open', '      b: config               # open'],
    ])
  })

  it('replaces the existing producer, since an input takes only one', () => {
    const result = setSource(SPEC, { from: 'backup', to: 'combiner', type: 'a' })!
    expect(changedLines(SPEC, result)).toEqual([
      ['      a: sensor        # confirmed', '      a: backup        # confirmed'],
    ])
    expect(sourceOf(result, 'combiner', 'a')).toBe('backup')
  })

  it('replaces an explicit null', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  c:\n    requires:\n      t: null\n'
    expect(setSource(text, { from: 'p', to: 'c', type: 't' })).toBe(text.replace('t: null', 't: p'))
  })

  it('works inside a flow mapping', () => {
    const text = 'nodes:\n  p: { produces: [t, u] }\n  c: { requires: { t:, u }, produces: [v] }\n'
    const once = setSource(text, { from: 'p', to: 'c', type: 't' })!
    expect(once).toContain('{ requires: { t: p, u }, produces: [v] }')
    const twice = setSource(once, { from: 'p', to: 'c', type: 'u' })!
    expect(twice).toContain('{ requires: { t: p, u: p }, produces: [v] }')
  })

  it('turns an inline list into a mapping', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  c:\n    requires: [t, u]   # needs both\n'
    const result = setSource(text, { from: 'p', to: 'c', type: 't' })!
    expect(changedLines(text, result)).toEqual([
      ['    requires: [t, u]   # needs both', '    requires: { t: p, u: }   # needs both'],
    ])
    expect(parseSpec(result).graph?.nodes.get('c')?.requires).toEqual(['t', 'u'])
  })

  it('turns a block list into a mapping, keeping comments', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  c:\n    requires:\n      - t   # first\n      - u\n'
    const result = setSource(text, { from: 'p', to: 'c', type: 't' })!
    expect(changedLines(text, result)).toEqual([
      ['      - t   # first', '      t: p   # first'],
      ['      - u', '      u:'],
    ])
  })

  it('falls back to rewriting when the list is not indented under its key', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  c:\n    requires:\n    - t\n    - u\n'
    const result = setSource(text, { from: 'p', to: 'c', type: 't' })!
    expect(sourceOf(result, 'c', 't')).toBe('p')
    expect(parseSpec(result).graph?.nodes.get('c')?.requires).toEqual(['t', 'u'])
    expect(parseSpec(result).diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  })

  it('quotes names that YAML would otherwise misread', () => {
    const text = 'nodes:\n  "my node": { produces: [t] }\n  "no": { produces: [t] }\n  c:\n    requires:\n      t:\n'
    expect(setSource(text, { from: 'my node', to: 'c', type: 't' })).toContain('t: "my node"')
    const result = setSource(text, { from: 'no', to: 'c', type: 't' })!
    expect(result).toContain('t: "no"')
    expect(sourceOf(result, 'c', 't')).toBe('no')
  })

  it('refuses an edit that would not be valid', () => {
    expect(setSource(SPEC, { from: 'config', to: 'combiner', type: 'a' })).toBeNull() // wrong type
    expect(setSource(SPEC, { from: 'ghost', to: 'combiner', type: 'a' })).toBeNull() // no such node
    expect(setSource(SPEC, { from: 'sensor', to: 'sensor', type: 'a' })).toBeNull() // no such input
    expect(setSource('nodes: [broken', { from: 'a', to: 'b', type: 't' })).toBeNull()
  })
})

describe('clearSource', () => {
  it('removes just the producer name', () => {
    const result = clearSource(SPEC, { to: 'combiner', type: 'a' })!
    expect(changedLines(SPEC, result)).toEqual([
      ['      a: sensor        # confirmed', '      a:        # confirmed'],
    ])
    expect(sourceOf(result, 'combiner', 'a')).toBeUndefined()
  })

  it('works inside a flow mapping', () => {
    const text = 'nodes:\n  p: { produces: [t, u] }\n  c: { requires: { t: p, u: p } }\n'
    const result = clearSource(text, { to: 'c', type: 't' })!
    expect(sourceOf(result, 'c', 't')).toBeUndefined()
    expect(sourceOf(result, 'c', 'u')).toBe('p')
  })

  it('is a no-op for an input that is already open', () => {
    expect(clearSource(SPEC, { to: 'combiner', type: 'b' })).toBe(SPEC)
  })

  it('undoes setSource exactly', () => {
    const connected = setSource(SPEC, { from: 'config', to: 'combiner', type: 'b' })!
    expect(clearSource(connected, { to: 'combiner', type: 'b' })).toBe(SPEC)
  })
})

describe('layout', () => {
  const positions = new Map([
    ['sensor', { x: 0, y: 40.4 }],
    ['combiner', { x: 319.6, y: -12 }],
    ['ghost', { x: 1, y: 1 }],
  ])

  it('appends a layout section, rounded, for existing nodes only', () => {
    const result = writeLayout(SPEC, positions)!
    expect(result).toBe(`${SPEC}\nlayout:\n  sensor: { x: 0, y: 40 }\n  combiner: { x: 320, y: -12 }\n`)
  })

  it('replaces an existing section in place', () => {
    const text = `layout:\n  sensor: { x: 9, y: 9 }   # old\n\n${SPEC}`
    const result = writeLayout(text, positions)!
    expect(result).toBe(`layout:\n  sensor: { x: 0, y: 40 }\n  combiner: { x: 320, y: -12 }\n\n${SPEC}`)
  })

  it('is stable when written twice', () => {
    const once = writeLayout(SPEC, positions)!
    expect(writeLayout(once, positions)).toBe(once)
  })

  it('removes the section again without leaving a gap', () => {
    const withLayout = writeLayout(SPEC, positions)!
    expect(clearLayout(withLayout)).toBe(SPEC)
    expect(clearLayout(SPEC)).toBe(SPEC)
    const leading = `layout:\n  sensor: { x: 9, y: 9 }\n\n${SPEC}`
    expect(clearLayout(leading)).toBe(SPEC)
  })

  it('writes into a document that has no nodes section yet', () => {
    expect(writeLayout('# empty\n', positions)).toBe('# empty\n')
  })

  it('falls back to rewriting for a flow-style document', () => {
    const text = '{ nodes: { a: { produces: [t] }, b: { requires: [t] } } }\n'
    const result = writeLayout(text, new Map([['a', { x: 5, y: 6 }]]))!
    expect([...parseSpec(result).graph!.positions]).toEqual([['a', { x: 5, y: 6 }]])
    expect(clearLayout(result)).not.toBeNull()
  })

  it('keeps sources and nodes untouched', () => {
    const result = writeLayout(SPEC, positions)!
    expect(sourceOf(result, 'combiner', 'a')).toBe('sensor')
    expect([...parseSpec(result).graph!.nodes.keys()]).toEqual([...parseSpec(SPEC).graph!.nodes.keys()])
  })
})
