import { describe, expect, it } from 'vitest'
import { clearLayout, clearSource, deleteSelection, setSource, writeLayout } from './edit'
import { inputKey, parseRef, refText, type PortRef } from './model'
import { parseSpec } from './parse'

const NODES = `# pipeline
nodes:
  sensor:   { produces: { a: a } }   # aligned by hand
  backup:   { produces: { a: a } }
  config:   { produces: { b: b } }

  combiner:
    requires: { main: a, cfg: b }
    produces: { c: c }
`
const WIRES = `wires:
  combiner.main: sensor.a   # confirmed
`
const LAYOUT = `layout:
  sensor: { x: 0, y: 0 }
`
const SPEC = `${NODES}\n${WIRES}\n${LAYOUT}`
/** The same diagram without saved positions. */
const UNPLACED = `${NODES}\n${WIRES}`
const NO_WIRES = 'nodes:\n  p: { produces: { t: t } }\n  c: { requires: { t: t } }\n'
const PLACED = '\nlayout:\n  p: { x: 0, y: 0 }\n'

const ref = (text: string): PortRef => parseRef(text)!
const wire = (from: string, to: string) => ({ from: ref(from), to: ref(to) })

/** What feeds the input, as `node.port`. */
const sourceOf = (text: string, input: string) => {
  const to = ref(input)
  const source = parseSpec(text).graph?.sources.get(inputKey(to.node, to.port))
  return source && refText(source)
}

/** The lines that differ between two texts, as [before, after] pairs. */
function changedLines(before: string, after: string): [string, string][] {
  const a = before.split('\n')
  const b = after.split('\n')
  expect(b.length).toBe(a.length)
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line, b[i] ?? ''] as [string, string]]))
}

describe('setSource', () => {
  it('replaces only the value of an existing wire', () => {
    const result = setSource(SPEC, wire('backup.a', 'combiner.main'))!
    expect(changedLines(SPEC, result)).toEqual([
      ['  combiner.main: sensor.a   # confirmed', '  combiner.main: backup.a   # confirmed'],
    ])
  })

  it('adds a wire at the end of the section', () => {
    const line = '  combiner.main: sensor.a   # confirmed\n'
    expect(setSource(SPEC, wire('config.b', 'combiner.cfg'))).toBe(
      SPEC.replace(line, `${line}  combiner.cfg: config.b\n`),
    )
  })

  it('fills an empty value', () => {
    expect(setSource(`${NO_WIRES}wires:\n  c.t:\n`, wire('p.t', 'c.t'))).toBe(`${NO_WIRES}wires:\n  c.t: p.t\n`)
    expect(setSource(`${NO_WIRES}wires:\n`, wire('p.t', 'c.t'))).toBe(`${NO_WIRES}wires:\n  c.t: p.t\n`)
  })

  it('creates the section at the end', () => {
    expect(setSource(NO_WIRES, wire('p.t', 'c.t'))).toBe(`${NO_WIRES}\nwires:\n  c.t: p.t\n`)
  })

  it('creates the section before the layout', () => {
    expect(setSource(NO_WIRES + PLACED, wire('p.t', 'c.t'))).toBe(`${NO_WIRES}\nwires:\n  c.t: p.t\n${PLACED}`)
  })

  it('never touches a node definition', () => {
    const result = setSource(NO_WIRES, wire('p.t', 'c.t'))!
    expect(result.startsWith(NO_WIRES)).toBe(true)
    const again = setSource(SPEC, wire('config.b', 'combiner.cfg'))!
    expect(again.startsWith(NODES)).toBe(true)
  })

  it('replaces a wire that is in error', () => {
    const stale = `${NO_WIRES}wires:\n  c.t: p.gone\n`
    expect(parseSpec(stale).diagnostics.map((d) => d.message)).toEqual(['`p.gone` is not an output.'])
    expect(setSource(stale, wire('p.t', 'c.t'))).toBe(`${NO_WIRES}wires:\n  c.t: p.t\n`)
  })

  it('quotes names that YAML would otherwise misread', () => {
    const text = 'nodes:\n  "front camera": { produces: { image: image } }\n  view: { requires: { image: image } }\n'
    const result = setSource(text, { from: { node: 'front camera', port: 'image' }, to: ref('view.image') })!
    expect(result).toContain('\n  view.image: "front camera.image"\n')
    expect(sourceOf(result, 'view.image')).toBe('front camera.image')
  })

  it('refuses an edit that would not be valid', () => {
    expect(setSource(SPEC, wire('config.b', 'combiner.main'))).toBeNull() // wrong type
    expect(setSource(SPEC, wire('ghost.a', 'combiner.main'))).toBeNull() // no such node
    expect(setSource(SPEC, wire('sensor.x', 'combiner.main'))).toBeNull() // no such output
    expect(setSource(SPEC, wire('sensor.a', 'combiner.x'))).toBeNull() // no such input
    expect(setSource('nodes: [broken', wire('a.t', 'b.t'))).toBeNull()
  })

  it('falls back to rewriting a flow-style document', () => {
    const text = '{ nodes: { p: { produces: { t: t } }, c: { requires: { t: t } } } }\n'
    const result = setSource(text, wire('p.t', 'c.t'))!
    expect(sourceOf(result, 'c.t')).toBe('p.t')
    expect(sourceOf(clearSource(result, ref('c.t'))!, 'c.t')).toBeUndefined()
  })
})

describe('clearSource', () => {
  const TWO = setSource(SPEC, wire('config.b', 'combiner.cfg'))!

  it('removes the line of the wire', () => {
    expect(clearSource(TWO, ref('combiner.main'))).toBe(TWO.replace('  combiner.main: sensor.a   # confirmed\n', ''))
  })

  it('removes the section with its last wire, without leaving a gap', () => {
    expect(clearSource(SPEC, ref('combiner.main'))).toBe(`${NODES}\n${LAYOUT}`)
    expect(clearSource(UNPLACED, ref('combiner.main'))).toBe(NODES)
  })

  it('leaves another input of the same output alone', () => {
    const text = 'nodes:\n  p: { produces: { t: t } }\n  c: { requires: { x: t, y: t } }\nwires:\n  c.x: p.t\n  c.y: p.t\n'
    const result = clearSource(text, ref('c.x'))!
    expect(sourceOf(result, 'c.x')).toBeUndefined()
    expect(sourceOf(result, 'c.y')).toBe('p.t')
  })

  it('is a no-op for an input that is already open', () => {
    expect(clearSource(SPEC, ref('combiner.cfg'))).toBe(SPEC)
  })

  it('undoes setSource exactly', () => {
    expect(clearSource(TWO, ref('combiner.cfg'))).toBe(SPEC)
    for (const text of [NO_WIRES, NO_WIRES + PLACED]) {
      expect(clearSource(setSource(text, wire('p.t', 'c.t'))!, ref('c.t'))).toBe(text)
    }
  })
})

describe('deleteSelection', () => {
  const SENSOR = '  sensor:   { produces: { a: a } }   # aligned by hand\n'
  const nodes = (...names: string[]) => ({ nodes: names, inputs: [] })
  /** The result of a deletion, which must leave nothing in error behind. */
  const clean = (result: string | null) => {
    expect(result).not.toBeNull()
    expect(parseSpec(result!).diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    return result!
  }

  it('removes a node with its wire and its position', () => {
    expect(clean(deleteSelection(SPEC, nodes('sensor')))).toBe(NODES.replace(SENSOR, ''))
  })

  it('removes a node written over several lines, without leaving a gap', () => {
    const result = clean(deleteSelection(SPEC, nodes('combiner')))
    expect(result).toBe(`${NODES.slice(0, NODES.indexOf('\n  combiner:'))}\n${LAYOUT}`)
    expect(result).not.toContain('\n\n\n')
  })

  it('keeps comment lines above the node', () => {
    const noted = NODES.replace('  backup:', '  # note\n  backup:')
    expect(clean(deleteSelection(noted, nodes('backup')))).toBe(NODES.replace(/ {2}backup:.*\n/, '  # note\n'))
    const text = 'nodes:\n  a:\n    produces: { t: t }\n  # about b\n  b: { requires: { t: t } }\n'
    expect(deleteSelection(text, nodes('a'))).toBe('nodes:\n  # about b\n  b: { requires: { t: t } }\n')
  })

  it('keeps the positions of the other nodes', () => {
    const result = clean(deleteSelection(`${SPEC}  backup: { x: 5, y: 6 }\n`, nodes('sensor')))
    expect(result).toBe(`${NODES.replace(SENSOR, '')}\nlayout:\n  backup: { x: 5, y: 6 }\n`)
  })

  it('removes wires that are in error', () => {
    const text = `${NODES}\nwires:\n  combiner.main: sensor.a\n  combiner.cfg: sensor.a\n`
    expect(clean(deleteSelection(text, nodes('sensor')))).toBe(NODES.replace(SENSOR, ''))
  })

  it('removes a half-written wire', () => {
    const result = clean(deleteSelection(`${NODES}\nwires:\n  combiner.cfg:\n`, nodes('combiner')))
    expect(result).not.toContain('wires')
  })

  it('takes nodes and wires in one call', () => {
    const result = clean(deleteSelection(SPEC, { nodes: ['config'], inputs: [ref('combiner.main')] }))
    const graph = parseSpec(result).graph!
    expect([...graph.nodes.keys()]).toEqual(['sensor', 'backup', 'combiner'])
    expect(graph.sources.size).toBe(0)
  })

  it('accepts a wire attached to a deleted node', () => {
    const both = deleteSelection(SPEC, { nodes: ['sensor'], inputs: [ref('combiner.main')] })
    expect(both).toBe(deleteSelection(SPEC, nodes('sensor')))
  })

  it('leaves the types section alone', () => {
    const types = 'types:\n  a: { color: "#4fc3f7" }\n\n'
    const result = clean(deleteSelection(types + SPEC, nodes('sensor', 'backup')))
    expect(result.startsWith(types)).toBe(true)
    expect([...parseSpec(result).graph!.nodes.keys()]).toEqual(['config', 'combiner'])
  })

  it('can remove the last node', () => {
    const result = clean(deleteSelection('nodes:\n  only: { produces: { t: t } }\n', nodes('only')))
    expect(parseSpec(result).graph?.nodes.size).toBe(0)
  })

  it('changes nothing when there is nothing to delete', () => {
    expect(deleteSelection(SPEC, nodes('ghost'))).toBe(SPEC)
    expect(deleteSelection(SPEC, { nodes: [], inputs: [ref('combiner.cfg')] })).toBe(SPEC)
    expect(deleteSelection('nodes: [broken', nodes('a'))).toBeNull()
  })

  it('falls back to rewriting a flow-style document', () => {
    const text = '{ nodes: { p: { produces: { t: t } }, c: { requires: { t: t } } }, wires: { c.t: p.t }, layout: { p: { x: 1, y: 2 } } }\n'
    const graph = parseSpec(clean(deleteSelection(text, nodes('p')))).graph!
    expect([...graph.nodes.keys()]).toEqual(['c'])
    expect(graph.sources.size).toBe(0)
    expect(graph.positions.size).toBe(0)
  })
})

describe('layout', () => {
  const positions = new Map([
    ['sensor', { x: 0, y: 40.4 }],
    ['combiner', { x: 319.6, y: -12 }],
    ['ghost', { x: 1, y: 1 }],
  ])

  it('appends a layout section, rounded, for existing nodes only', () => {
    const result = writeLayout(UNPLACED, positions)!
    expect(result).toBe(`${UNPLACED}\nlayout:\n  sensor: { x: 0, y: 40 }\n  combiner: { x: 320, y: -12 }\n`)
  })

  it('replaces an existing section in place', () => {
    const text = `layout:\n  sensor: { x: 9, y: 9 }   # old\n\n${UNPLACED}`
    const result = writeLayout(text, positions)!
    expect(result).toBe(`layout:\n  sensor: { x: 0, y: 40 }\n  combiner: { x: 320, y: -12 }\n\n${UNPLACED}`)
  })

  it('is stable when written twice', () => {
    const once = writeLayout(UNPLACED, positions)!
    expect(writeLayout(once, positions)).toBe(once)
  })

  it('removes the section again without leaving a gap', () => {
    const withLayout = writeLayout(UNPLACED, positions)!
    expect(clearLayout(withLayout)).toBe(UNPLACED)
    expect(clearLayout(UNPLACED)).toBe(UNPLACED)
    const leading = `layout:\n  sensor: { x: 9, y: 9 }\n\n${UNPLACED}`
    expect(clearLayout(leading)).toBe(UNPLACED)
  })

  it('writes into a document that has no nodes section yet', () => {
    expect(writeLayout('# empty\n', positions)).toBe('# empty\n')
  })

  it('falls back to rewriting for a flow-style document', () => {
    const text = '{ nodes: { a: { produces: { t: t } }, b: { requires: { t: t } } } }\n'
    const result = writeLayout(text, new Map([['a', { x: 5, y: 6 }]]))!
    expect([...parseSpec(result).graph!.positions]).toEqual([['a', { x: 5, y: 6 }]])
    expect(clearLayout(result)).not.toBeNull()
  })

  it('keeps sources and nodes untouched', () => {
    const result = writeLayout(UNPLACED, positions)!
    expect(sourceOf(result, 'combiner.main')).toBe('sensor.a')
    expect([...parseSpec(result).graph!.nodes.keys()]).toEqual([...parseSpec(UNPLACED).graph!.nodes.keys()])
  })
})
