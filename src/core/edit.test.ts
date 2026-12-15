import { describe, expect, it } from 'vitest'
import {
  clearLayout,
  clearSource,
  deleteSelection,
  layoutEntries,
  renameNode,
  renamePort,
  setSource,
  writeLayout,
} from './edit'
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

describe('deleteSelection with wires written in another order than the nodes', () => {
  const text =
    'nodes:\n  a: { produces: { t: t } }\n  b: { requires: { t: t }, produces: { u: u } }\n  c: { requires: { u: u } }\n  d: { requires: { t: t } }\nwires:\n  c.u: b.u\n  d.t: a.t\n  b.t: a.t\n'

  it('removes a node and its wire in place', () => {
    expect(deleteSelection(text, { nodes: ['d'], inputs: [] })).toBe(
      text.replace('  d: { requires: { t: t } }\n', '').replace('  d.t: a.t\n', ''),
    )
  })

  it('removes a wire in place', () => {
    expect(deleteSelection(text, { nodes: [], inputs: [ref('c.u')] })).toBe(text.replace('  c.u: b.u\n', ''))
  })
})

describe('renameNode', () => {
  it('renames the node, the wires from it and its position, and nothing else', () => {
    const result = renameNode(SPEC, 'sensor', 'lidar')!
    expect(changedLines(SPEC, result)).toEqual([
      ['  sensor:   { produces: { a: a } }   # aligned by hand', '  lidar:   { produces: { a: a } }   # aligned by hand'],
      ['  combiner.main: sensor.a   # confirmed', '  combiner.main: lidar.a   # confirmed'],
      ['  sensor: { x: 0, y: 0 }', '  lidar: { x: 0, y: 0 }'],
    ])
    const graph = parseSpec(result).graph!
    expect([...graph.nodes.keys()]).toEqual(['lidar', 'backup', 'config', 'combiner'])
    expect(sourceOf(result, 'combiner.main')).toBe('lidar.a')
    expect(graph.positions.get('lidar')).toEqual({ x: 0, y: 0 })
  })

  it('renames the wires to the node', () => {
    const result = renameNode(SPEC, 'combiner', 'mixer')!
    expect(changedLines(SPEC, result)).toEqual([
      ['  combiner:', '  mixer:'],
      ['  combiner.main: sensor.a   # confirmed', '  mixer.main: sensor.a   # confirmed'],
    ])
  })

  it('quotes a name that needs it, also inside references', () => {
    const result = renameNode(SPEC, 'sensor', 'front camera')!
    expect(result).toContain('  "front camera":   { produces: { a: a } }')
    expect(result).toContain('  combiner.main: "front camera.a"   # confirmed')
    expect(sourceOf(result, 'combiner.main')).toBe('front camera.a')
    expect(renameNode(result, 'front camera', 'sensor')).toBe(SPEC)
  })

  it('renames a wire that is in error too, so nothing is left pointing at the old name', () => {
    const broken = `${UNPLACED}  combiner.cfg: sensor.a\n` // wrong type
    expect(renameNode(broken, 'sensor', 'lidar')).toContain('  combiner.cfg: lidar.a\n')
  })

  it('leaves a node whose name merely starts the same alone', () => {
    const text = 'nodes:\n  a: { produces: { t: t } }\n  ab: { produces: { t: t } }\n  c: { requires: { x: t, y: t } }\nwires:\n  c.x: a.t\n  c.y: ab.t\n'
    expect(renameNode(text, 'a', 'z')).toBe(text.replace('  a: {', '  z: {').replace('c.x: a.t', 'c.x: z.t'))
  })

  it('does not mind wires written in another order than the nodes', () => {
    const text =
      'nodes:\n  a: { produces: { t: t } }\n  b: { requires: { t: t }, produces: { u: u } }\n  c: { requires: { u: u } }\nwires:\n  c.u: b.u\n  b.t: a.t\n'
    expect(renameNode(text, 'a', 'z')).toBe(text.replace('  a: {', '  z: {').replace('b.t: a.t', 'b.t: z.t'))
  })

  it('refuses a name that is empty, has a dot or is taken, and a node that does not exist', () => {
    expect(renameNode(SPEC, 'sensor', '')).toBeNull()
    expect(renameNode(SPEC, 'sensor', 'a.b')).toBeNull()
    expect(renameNode(SPEC, 'sensor', 'backup')).toBeNull()
    expect(renameNode(SPEC, 'nobody', 'x')).toBeNull()
    expect(renameNode(SPEC, 'sensor', 'sensor')).toBe(SPEC)
  })
})

describe('renamePort', () => {
  it('renames an input and the wire to it', () => {
    const result = renamePort(SPEC, ref('combiner.main'), 'requires', 'primary')!
    expect(changedLines(SPEC, result)).toEqual([
      ['    requires: { main: a, cfg: b }', '    requires: { primary: a, cfg: b }'],
      ['  combiner.main: sensor.a   # confirmed', '  combiner.primary: sensor.a   # confirmed'],
    ])
    expect(sourceOf(result, 'combiner.primary')).toBe('sensor.a')
  })

  it('renames an output and the wires from it, keeping its type', () => {
    const result = renamePort(SPEC, ref('sensor.a'), 'produces', 'out')!
    expect(changedLines(SPEC, result)).toEqual([
      ['  sensor:   { produces: { a: a } }   # aligned by hand', '  sensor:   { produces: { out: a } }   # aligned by hand'],
      ['  combiner.main: sensor.a   # confirmed', '  combiner.main: sensor.out   # confirmed'],
    ])
    expect(parseSpec(result).graph!.nodes.get('sensor')!.produces).toEqual([{ name: 'out', type: 'a' }])
  })

  it('writes out the type of a port that was named after it', () => {
    const text = 'nodes:\n  p: { produces: { t: } }\n  c:\n    requires:\n      t:\nwires:\n  c.t: p.t\n'
    const output = renamePort(text, ref('p.t'), 'produces', 'out')!
    expect(output).toBe('nodes:\n  p: { produces: { out: t } }\n  c:\n    requires:\n      t:\nwires:\n  c.t: p.out\n')
    const input = renamePort(output, ref('c.t'), 'requires', 'in')!
    expect(input).toBe('nodes:\n  p: { produces: { out: t } }\n  c:\n    requires:\n      in: t\nwires:\n  c.in: p.out\n')
  })

  it('tells an input from an output of the same name', () => {
    const text =
      'nodes:\n  a: { produces: { x: t } }\n  m: { requires: { x: t }, produces: { x: t } }\n  z: { requires: { x: t } }\nwires:\n  m.x: a.x\n  z.x: m.x\n'
    expect(renamePort(text, ref('m.x'), 'requires', 'in')).toBe(
      text.replace('m: { requires: { x: t }', 'm: { requires: { in: t }').replace('m.x: a.x', 'm.in: a.x'),
    )
    expect(renamePort(text, ref('m.x'), 'produces', 'out')).toBe(
      text.replace('produces: { x: t } }\n  z', 'produces: { out: t } }\n  z').replace('z.x: m.x', 'z.x: m.out'),
    )
  })

  it('takes a name with a dot, and quotes what needs it', () => {
    const result = renamePort(SPEC, ref('combiner.main'), 'requires', 'in.main one')!
    expect(result).toContain('requires: { "in.main one": a, cfg: b }')
    expect(result).toContain('  "combiner.in.main one": sensor.a   # confirmed')
    expect(sourceOf(result, 'combiner.in.main one')).toBe('sensor.a')
  })

  it('refuses a name that is empty or taken on that side, and a port that does not exist', () => {
    expect(renamePort(SPEC, ref('combiner.main'), 'requires', '')).toBeNull()
    expect(renamePort(SPEC, ref('combiner.main'), 'requires', 'cfg')).toBeNull()
    expect(renamePort(SPEC, ref('combiner.nope'), 'requires', 'x')).toBeNull()
    expect(renamePort(SPEC, ref('combiner.main'), 'produces', 'x')).toBeNull()
    expect(renamePort(SPEC, ref('combiner.main'), 'requires', 'main')).toBe(SPEC)
    // An input may share its name with an output of the node.
    expect(renamePort(SPEC, ref('combiner.main'), 'requires', 'c')).not.toBeNull()
  })
})

const GROUPED = `nodes:
  a: { produces: { t: t } }
  b: { requires: { t: t } }
  c: { requires: { t: t } }

wires:
  b.t: a.t

groups:
  g: [a, b]   # the pair
`
/** Where the nodes are on the canvas, in the order `layout` lists them. */
const placesOf = (text: string) => [...parseSpec(text).graph!.positions]

describe('layout with groups', () => {
  it('lists a group, then its members as offsets, then loose nodes', () => {
    const entries = layoutEntries(
      new Map([['g', ['a', 'b']]]),
      new Map([
        ['c', { x: 5, y: 5 }],
        ['a', { x: 110.4, y: 60 }],
        ['b', { x: 100, y: 90.6 }],
      ]),
    )
    expect([...entries]).toEqual([
      ['g', { x: 100, y: 60 }],
      ['a', { x: 10, y: 0 }],
      ['b', { x: 0, y: 31 }],
      ['c', { x: 5, y: 5 }],
    ])
  })

  it('leaves out a group none of whose members has a position', () => {
    expect([...layoutEntries(new Map([['g', ['a']]]), new Map([['c', { x: 1, y: 2 }]]))]).toEqual([['c', { x: 1, y: 2 }]])
  })

  it('writes canvas positions so that they read back the same', () => {
    const wanted = new Map([
      ['a', { x: 100, y: 60 }],
      ['b', { x: 400, y: 20 }],
      ['c', { x: 0, y: 300 }],
    ])
    const result = writeLayout(GROUPED, wanted)!
    expect(result).toBe(
      `${GROUPED}\nlayout:\n  g: { x: 100, y: 20 }\n  a: { x: 0, y: 40 }\n  b: { x: 300, y: 0 }\n  c: { x: 0, y: 300 }\n`,
    )
    expect(new Map(placesOf(result))).toEqual(wanted)
  })

  it('moving a group changes only its own line', () => {
    const placed = writeLayout(GROUPED, new Map([['a', { x: 100, y: 60 }], ['b', { x: 400, y: 20 }]]))!
    const moved = writeLayout(placed, new Map([['a', { x: 150, y: 70 }], ['b', { x: 450, y: 30 }]]))!
    expect(changedLines(placed, moved)).toEqual([['  g: { x: 100, y: 20 }', '  g: { x: 150, y: 30 }']])
  })
})

describe('node edits in a spec with groups', () => {
  const PLACED = writeLayout(
    GROUPED,
    new Map([
      ['a', { x: 100, y: 60 }],
      ['b', { x: 400, y: 20 }],
      ['c', { x: 0, y: 300 }],
    ]),
  )!

  it('a wire edit leaves groups alone', () => {
    expect(setSource(PLACED, wire('a.t', 'c.t'))).toContain('  g: [a, b]   # the pair\n')
  })

  it('deleting a node takes it out of its group and keeps the others in place', () => {
    const result = deleteSelection(PLACED, { nodes: ['b'], inputs: [] })!
    expect(result).toContain('  g: [a]   # the pair\n')
    expect(placesOf(result)).toEqual([
      ['a', { x: 100, y: 60 }],
      ['c', { x: 0, y: 300 }],
    ])
  })

  it('deleting the last node of a group removes the group, its position and an emptied section', () => {
    const result = deleteSelection(PLACED, { nodes: ['a', 'b'], inputs: [] })!
    expect(result).not.toContain('groups:')
    expect(result).toContain('layout:\n  c: { x: 0, y: 300 }\n')
  })

  it('deleting a loose node leaves the groups section as it is', () => {
    const result = deleteSelection(PLACED, { nodes: ['c'], inputs: [] })!
    expect(result).toContain('groups:\n  g: [a, b]   # the pair\n\nlayout:\n  g: { x: 100, y: 20 }\n')
  })

  it('dissolving a group keeps its nodes where they are', () => {
    const result = deleteSelection(PLACED, { nodes: [], inputs: [], groups: ['g'] })!
    expect(parseSpec(result).graph!.groups.size).toBe(0)
    expect(new Map(placesOf(result))).toEqual(new Map(placesOf(PLACED)))
    expect(result).toContain('  a: { x: 100, y: 60 }\n')
  })

  it('dissolving a group without saved positions writes none', () => {
    const result = deleteSelection(GROUPED, { nodes: [], inputs: [], groups: ['g'] })!
    expect(result).toBe(GROUPED.slice(0, GROUPED.indexOf('\ngroups:')))
  })

  it('takes a group and its members in one go', () => {
    const result = deleteSelection(PLACED, { nodes: ['a', 'b'], inputs: [], groups: ['g'] })!
    expect([...parseSpec(result).graph!.nodes.keys()]).toEqual(['c'])
    expect(result).not.toContain('groups:')
  })

  describe('positions that are not whole pixels', () => {
    const LOOSE = 'nodes:\n  a: {}\n  b: {}\n  c: {}\nlayout:\n  a: { x: 10.5, y: 0 }\n  b: { x: 200, y: 0.25 }\n  c: { x: 400, y: 0 }\n'
    const FRAMED = `nodes:\n  a: {}\n  b: {}\n  c: {}\ngroups:\n  g: [a, b]\nlayout:\n  g: { x: 100.5, y: 60 }\n  a: { x: 0, y: 0 }\n  b: { x: 0.25, y: 90 }\n  c: { x: 400.75, y: 0 }\n`

    it('deleting a node leaves the other positions as they were written', () => {
      expect(deleteSelection(LOOSE, { nodes: ['c'], inputs: [] })).toBe(
        'nodes:\n  a: {}\n  b: {}\nlayout:\n  a: { x: 10.5, y: 0 }\n  b: { x: 200, y: 0.25 }\n',
      )
    })

    it('dissolving a group keeps its nodes where they are', () => {
      const result = deleteSelection(FRAMED, { nodes: [], inputs: [], groups: ['g'] })
      expect(result).not.toBeNull()
      expect(new Map(placesOf(result!))).toEqual(new Map(placesOf(FRAMED)))
    })

    it('deleting a member of a group puts the rest of the group on whole pixels', () => {
      const result = deleteSelection(FRAMED, { nodes: ['a'], inputs: [] })
      expect(result).not.toBeNull()
      expect(new Map(placesOf(result!))).toEqual(
        new Map([
          ['b', { x: 101, y: 150 }],
          ['c', { x: 400.75, y: 0 }],
        ]),
      )
    })
  })

  it('renames a node inside its group and its position', () => {
    const result = renameNode(PLACED, 'a', 'front camera')!
    expect(result).toContain('  g: ["front camera", b]   # the pair\n')
    expect(placesOf(result)[0]).toEqual(['front camera', { x: 100, y: 60 }])
  })

  it('refuses to give a node the name of a group', () => {
    expect(renameNode(PLACED, 'c', 'g')).toBeNull()
  })
})
