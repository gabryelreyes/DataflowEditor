import { describe, expect, it } from 'vitest'
import { deriveWires, inputKey, possibleWires } from './model'
import { parseSpec } from './parse'

const SPEC = `
types:
  a: { color: "#4fc3f7" }
nodes:
  sensor:   { produces: [a] }
  backup:   { produces: [a] }
  config:   { produces: [b] }
  combiner:
    requires:
      a: sensor
      b:
    produces: [c]
  sink:
    requires: [c, d]
`

const graphOf = (text: string) => {
  const { graph } = parseSpec(text)
  if (!graph) throw new Error('expected a graph')
  return graph
}
const messages = (text: string, severity?: 'error' | 'warning') =>
  parseSpec(text)
    .diagnostics.filter((d) => !severity || d.severity === severity)
    .map((d) => d.message)

describe('parseSpec', () => {
  it('reads nodes, ports and confirmed sources', () => {
    const graph = graphOf(SPEC)
    expect([...graph.nodes.keys()]).toEqual(['sensor', 'backup', 'config', 'combiner', 'sink'])
    expect(graph.nodes.get('combiner')).toEqual({ requires: ['a', 'b'], produces: ['c'] })
    expect(graph.nodes.get('sink')).toEqual({ requires: ['c', 'd'], produces: [] })
    expect([...graph.sources]).toEqual([[inputKey('combiner', 'a'), 'sensor']])
  })

  it('uses declared colours and gives undeclared types an automatic one', () => {
    const graph = graphOf(SPEC)
    expect(graph.types.get('a')?.color).toBe('#4fc3f7')
    expect(graph.types.get('b')?.color).toMatch(/^#[0-9a-f]{6}$/)
    expect([...graph.types.keys()]).toEqual(['a', 'b', 'c', 'd'])
  })

  it('warns about every input without a confirmed source, and nothing else', () => {
    const { diagnostics } = parseSpec(SPEC)
    expect(diagnostics.map((d) => [d.severity, d.message, d.detail])).toEqual([
      ['warning', '`combiner` has no source for `b`.', 'Candidates: config'],
      ['warning', '`sink` has no source for `c`.', 'Candidates: combiner'],
      ['warning', '`sink` has no source for `d`.', 'No node produces this type.'],
    ])
    expect(diagnostics.map((d) => d.node)).toEqual(['combiner', 'sink', 'sink'])
  })

  it('points each diagnostic at the text it is about', () => {
    const [first] = parseSpec(SPEC).diagnostics
    expect(first?.range && SPEC.slice(...first.range)).toBe('b')
    expect(first?.line).toBe(11)
  })

  it('does not flag unused outputs or cycles', () => {
    const text = `
nodes:
  a: { requires: { y: b }, produces: [x, unused] }
  b: { requires: { x: a }, produces: [y] }
`
    expect(parseSpec(text).diagnostics).toEqual([])
  })

  it('treats an empty document as an empty graph', () => {
    expect(parseSpec('').graph?.nodes.size).toBe(0)
    expect(parseSpec('# just a comment\n').diagnostics).toEqual([])
  })

  it('returns no graph for a syntax error', () => {
    const result = parseSpec('nodes:\n  a: [1\n')
    expect(result.graph).toBeNull()
    expect(result.diagnostics[0]?.severity).toBe('error')
    expect(result.diagnostics[0]?.line).toBeGreaterThan(0)
  })

  it('shows only the first few of a cascade of syntax errors', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `  n${i}: { produces: [t] }`)
    const result = parseSpec(`nodes:\n  bad: ]\n${lines.join('\n')}\n`)
    expect(result.graph).toBeNull()
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.length).toBeLessThanOrEqual(3)
    expect(result.diagnostics[0]?.line).toBe(2)
  })

  it('returns no graph for duplicate keys or a non-mapping document', () => {
    expect(parseSpec('nodes:\n  a:\n  a:\n').graph).toBeNull()
    expect(parseSpec('- a\n- b\n').graph).toBeNull()
  })

  it('rejects a source that is not a node, and still offers suggestions', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  c: { requires: { t: nope } }\n'
    expect(messages(text)).toEqual(['`nope` is not a node.'])
    const graph = graphOf(text)
    expect(graph.sources.size).toBe(0)
    expect(deriveWires(graph)).toMatchObject([{ kind: 'suggestion', from: 'p', to: 'c', type: 't' }])
  })

  it('rejects a source that does not produce the type', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  q: { produces: [u] }\n  c: { requires: { t: q } }\n'
    expect(messages(text, 'error')).toEqual(['`q` does not produce `t`.'])
    expect(parseSpec(text).diagnostics[0]?.detail).toBe('Candidates: p')
  })

  it('rejects a node feeding itself', () => {
    const text = 'nodes:\n  f: { requires: { t: f }, produces: [t] }\n'
    expect(messages(text)).toEqual(['`f` cannot be its own source for `t`.'])
  })

  it('rejects several producers for one input', () => {
    const text = 'nodes:\n  p: { produces: [t] }\n  q: { produces: [t] }\n  c:\n    requires:\n      t: [p, q]\n'
    expect(messages(text)).toEqual(['`t` lists several producers. An input takes exactly one.'])
    expect(graphOf(text).sources.size).toBe(0)
  })

  it('reports wrong shapes without losing the rest of the spec', () => {
    const text = 'nodes:\n  a: nonsense\n  b: { produces: t }\n  c: { produces: [t] }\nextra: 1\n'
    expect(messages(text)).toEqual([
      'A node is a mapping with `requires` and/or `produces`.',
      '`produces` must be a list of type names.',
      'Unknown section. Expected `types`, `nodes` or `layout`.',
    ])
    expect([...graphOf(text).nodes.keys()]).toEqual(['a', 'b', 'c'])
  })

  it('warns about a colour that is not a hex value and falls back', () => {
    const text = 'types:\n  t: { color: bluish }\nnodes:\n  a: { produces: [t] }\n'
    expect(messages(text)).toEqual(['A colour must be a hex value such as "#4fc3f7".'])
    expect(graphOf(text).types.get('t')?.color).toMatch(/^#/)
  })

  it('reads saved positions and ignores those of nodes that no longer exist', () => {
    const text = 'nodes:\n  a:\nlayout:\n  a: { x: 10, y: -20 }\n  gone: { x: 1, y: 2 }\n'
    expect([...graphOf(text).positions]).toEqual([['a', { x: 10, y: -20 }]])
    expect(parseSpec(text).diagnostics).toEqual([])
  })

  it('accepts names that would break a plain object', () => {
    const text = 'nodes:\n  constructor: { produces: [__proto__] }\n  toString: { requires: { __proto__: constructor } }\n'
    const graph = graphOf(text)
    expect(parseSpec(text).diagnostics).toEqual([])
    expect(graph.sources.get(inputKey('toString', '__proto__'))).toBe('constructor')
  })
})

describe('wires', () => {
  it('draws one confirmed wire per connected input and a suggestion per candidate otherwise', () => {
    const wires = deriveWires(graphOf(SPEC)).map((w) => `${w.kind}: ${w.from} -${w.type}-> ${w.to}`)
    expect(wires).toEqual([
      'confirmed: sensor -a-> combiner',
      'suggestion: config -b-> combiner',
      'suggestion: combiner -c-> sink',
    ])
  })

  it('suggests every producer while an input is open', () => {
    const graph = graphOf(SPEC.replace('a: sensor', 'a:'))
    const forA = deriveWires(graph).filter((w) => w.type === 'a')
    expect(forA.map((w) => [w.kind, w.from])).toEqual([
      ['suggestion', 'sensor'],
      ['suggestion', 'backup'],
    ])
  })

  it('lists all compatible pairs for layout, whether confirmed or not', () => {
    const pairs = possibleWires(graphOf(SPEC)).map((w) => `${w.from}>${w.to}`)
    expect(pairs).toEqual(['sensor>combiner', 'backup>combiner', 'config>combiner', 'combiner>sink'])
  })
})
