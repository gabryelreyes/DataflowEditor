import { describe, expect, it } from 'vitest'
import { deriveWires, groupOf, inputKey, layoutSignature, possibleWires, refText } from './model'
import { parseSpec } from './parse'

const SPEC = `
types:
  pose: { color: "#ba68c8" }
nodes:
  camera:   { produces: { left: image, right: image } }
  odometry: { produces: { pose: pose } }
  gps:      { produces: { pose: } }
  fusion:
    requires: { pose_odom: pose, pose_gps: pose, left_img: image, map: }
    produces: { pose: pose }
wires:
  fusion.pose_odom: odometry.pose
  fusion.left_img: camera.left
`
/** SPEC with one more line under `wires:`. */
const withWire = (line: string) => `${SPEC}  ${line}\n`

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
  it('reads ports as `name: type`, the type defaulting to the name', () => {
    const graph = graphOf(SPEC)
    expect([...graph.nodes.keys()]).toEqual(['camera', 'odometry', 'gps', 'fusion'])
    expect(graph.nodes.get('camera')).toEqual({
      requires: [],
      produces: [
        { name: 'left', type: 'image' },
        { name: 'right', type: 'image' },
      ],
    })
    expect(graph.nodes.get('odometry')?.produces).toEqual([{ name: 'pose', type: 'pose' }])
    expect(graph.nodes.get('fusion')?.requires).toEqual([
      { name: 'pose_odom', type: 'pose' },
      { name: 'pose_gps', type: 'pose' },
      { name: 'left_img', type: 'image' },
      { name: 'map', type: 'map' },
    ])
  })

  it('reads wires', () => {
    expect([...graphOf(SPEC).sources]).toEqual([
      [inputKey('fusion', 'pose_odom'), { node: 'odometry', port: 'pose' }],
      [inputKey('fusion', 'left_img'), { node: 'camera', port: 'left' }],
    ])
  })

  it('uses declared colours and gives undeclared types an automatic one', () => {
    const graph = graphOf(SPEC)
    expect(graph.types.get('pose')?.color).toBe('#ba68c8')
    expect(graph.types.get('image')?.color).toMatch(/^#[0-9a-f]{6}$/)
    expect([...graph.types.keys()]).toEqual(['pose', 'image', 'map'])
  })

  it('warns about every input without a wire, and nothing else', () => {
    const { diagnostics } = parseSpec(SPEC)
    expect(diagnostics.map((d) => [d.severity, d.message, d.detail])).toEqual([
      ['warning', '`fusion` has no source for `pose_gps`.', 'Candidates: odometry.pose, gps.pose'],
      ['warning', '`fusion` has no source for `map`.', 'No node produces this type.'],
    ])
    expect(diagnostics.map((d) => d.node)).toEqual(['fusion', 'fusion'])
  })

  it('points each diagnostic at the text it is about', () => {
    const [first] = parseSpec(SPEC).diagnostics
    expect(first?.range && SPEC.slice(...first.range)).toBe('pose_gps')
    expect(first?.line).toBe(9)
    const [error] = parseSpec(withWire('fusion.pose_gps: camera.left')).diagnostics.filter(
      (d) => d.severity === 'error',
    )
    expect(error?.line).toBe(14)
  })

  it.each([
    ['fusion.nope: odometry.pose', '`fusion.nope` is not an input.'],
    ['nowhere.pose_gps: odometry.pose', '`nowhere.pose_gps` is not an input.'],
    ['fusion: odometry.pose', '`fusion` is not an input.'],
    ['fusion.: odometry.pose', '`fusion.` is not an input.'],
    ['.pose_gps: odometry.pose', '`.pose_gps` is not an input.'],
    ['fusion.pose_gps: odometry.nope', '`odometry.nope` is not an output.'],
    ['fusion.pose_gps: odometry', '`odometry` is not an output.'],
    ['fusion.pose_gps: odometry.', '`odometry.` is not an output.'],
    ['fusion.pose_gps: .pose', '`.pose` is not an output.'],
    ['fusion.pose_gps: camera.left', '`camera.left` is `image`, but `fusion.pose_gps` takes `pose`.'],
    ['fusion.pose_gps: fusion.pose', '`fusion` cannot feed itself.'],
    ['fusion.pose_gps: [gps.pose]', 'The source of `fusion.pose_gps` must be a single `node.port`.'],
  ])('rejects the wire `%s`', (line, message) => {
    const text = withWire(line)
    expect(messages(text, 'error')).toEqual([message])
    expect(graphOf(text).sources.size).toBe(2)
  })

  it('lists the candidates for a rejected wire and gives its input no second diagnostic', () => {
    const { diagnostics } = parseSpec(withWire('fusion.pose_gps: camera.left'))
    const error = diagnostics.find((d) => d.severity === 'error')
    expect(error?.detail).toBe('Candidates: odometry.pose, gps.pose')
    expect(error?.node).toBe('fusion')
    expect(diagnostics.filter((d) => d.message.includes('pose_gps') && d.severity === 'warning')).toEqual([])
  })

  it('treats an empty wire value as an open input', () => {
    const text = withWire('fusion.pose_gps:')
    expect(messages(text, 'error')).toEqual([])
    expect(messages(text, 'warning')).toContain('`fusion` has no source for `pose_gps`.')
  })

  it('splits references at the first dot', () => {
    const text = `
nodes:
  cam: { produces: { raw.image: sensor_msgs.Image } }
  view: { requires: { img: sensor_msgs.Image } }
wires:
  view.img: cam.raw.image
`
    expect(parseSpec(text).diagnostics).toEqual([])
    expect(graphOf(text).sources.get(inputKey('view', 'img'))).toEqual({ node: 'cam', port: 'raw.image' })
  })

  it('rejects a dot in a node name', () => {
    const text = 'nodes:\n  "a.b": { produces: { t: t } }\n  c: { produces: { t: t } }\n'
    expect(messages(text)).toEqual(['A node name must not contain `.`.'])
    expect([...graphOf(text).nodes.keys()]).toEqual(['c'])
  })

  it('rejects a list of types: a port is always `name: type`', () => {
    const text = 'nodes:\n  a: { produces: [t], requires: [u, v] }\n  b:\n    produces:\n      - t\n'
    expect(messages(text)).toEqual([
      '`produces` must be a mapping of `name: type`.',
      '`requires` must be a mapping of `name: type`.',
      '`produces` must be a mapping of `name: type`.',
    ])
    expect(graphOf(text).nodes.get('a')).toEqual({ requires: [], produces: [] })
  })

  it('allows one name as input and output of a node', () => {
    const text = 'nodes:\n  p: { produces: { t: t } }\n  n: { requires: { t: t }, produces: { t: t } }\nwires:\n  n.t: p.t\n'
    expect(parseSpec(text).diagnostics).toEqual([])
  })

  it('does not flag unused outputs or cycles', () => {
    const text = `
nodes:
  a: { requires: { y: y }, produces: { x: x, unused: unused } }
  b: { requires: { x: x }, produces: { y: y } }
wires:
  a.y: b.y
  b.x: a.x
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
    const lines = Array.from({ length: 40 }, (_, i) => `  n${i}: { produces: { t: t } }`)
    const result = parseSpec(`nodes:\n  bad: ]\n${lines.join('\n')}\n`)
    expect(result.graph).toBeNull()
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.length).toBeLessThanOrEqual(3)
    expect(result.diagnostics[0]?.line).toBe(2)
  })

  it('returns no graph for duplicate keys or a non-mapping document', () => {
    expect(parseSpec('nodes:\n  a:\n  a:\n').graph).toBeNull()
    expect(parseSpec('- a\n- b\n').graph).toBeNull()
    expect(parseSpec(withWire('fusion.pose_odom: gps.pose')).graph).toBeNull()
    expect(parseSpec('nodes:\n  a: { produces: { t: x, t: y } }\n').graph).toBeNull()
  })

  it('reports wrong shapes without losing the rest of the spec', () => {
    const text =
      'nodes:\n  a: nonsense\n  b: { produces: 5 }\n  c: { produces: { p: [x] } }\n  d: { produces: { t: t } }\nwires: [a]\nextra: 1\n'
    expect(messages(text)).toEqual([
      'A node is a mapping with `requires` and/or `produces`.',
      '`produces` must be a mapping of `name: type`.',
      'A port is written `name: type`.',
      '`wires` must be a mapping of `input: output`.',
      'Unknown section. Expected `types`, `nodes`, `wires`, `groups` or `layout`.',
    ])
    expect([...graphOf(text).nodes.keys()]).toEqual(['a', 'b', 'c', 'd'])
  })

  it('warns about a colour that is not a hex value and falls back', () => {
    const text = 'types:\n  t: { color: bluish }\nnodes:\n  a: { produces: { t: t } }\n'
    expect(messages(text)).toEqual(['A colour must be a hex value such as "#4fc3f7".'])
    expect(graphOf(text).types.get('t')?.color).toMatch(/^#/)
  })

  it('reads saved positions and ignores those of nodes that no longer exist', () => {
    const text = 'nodes:\n  a:\nlayout:\n  a: { x: 10, y: -20 }\n  gone: { x: 1, y: 2 }\n'
    expect([...graphOf(text).positions]).toEqual([['a', { x: 10, y: -20 }]])
    expect(parseSpec(text).diagnostics).toEqual([])
  })

  it('accepts names that would break a plain object', () => {
    const text =
      'nodes:\n  constructor: { produces: { __proto__: __proto__ } }\n  toString: { requires: { __proto__: __proto__ } }\nwires:\n  toString.__proto__: constructor.__proto__\n'
    const graph = graphOf(text)
    expect(parseSpec(text).diagnostics).toEqual([])
    expect(graph.sources.get(inputKey('toString', '__proto__'))).toEqual({ node: 'constructor', port: '__proto__' })
  })

  it('reads an old-format document without failing', () => {
    const text = 'nodes:\n  a: { produces: [pose] }\n  b: { requires: { pose: a } }\n'
    expect(graphOf(text).nodes.get('b')?.requires).toEqual([{ name: 'pose', type: 'a' }])
  })
})

describe('wires', () => {
  it('draws one confirmed wire per connected input and a suggestion per candidate otherwise', () => {
    const wires = deriveWires(graphOf(SPEC))
    expect(wires.map((w) => w.id)).toEqual([
      'confirmed|odometry.pose|fusion.pose_odom',
      'suggestion|odometry.pose|fusion.pose_gps',
      'suggestion|gps.pose|fusion.pose_gps',
      'confirmed|camera.left|fusion.left_img',
    ])
    expect(wires[1]).toMatchObject({
      kind: 'suggestion',
      from: { node: 'odometry', port: 'pose' },
      to: { node: 'fusion', port: 'pose_gps' },
      type: 'pose',
    })
  })

  it('suggests every output of the type, several per node', () => {
    const graph = graphOf(SPEC.replace('  fusion.left_img: camera.left\n', ''))
    const forImage = deriveWires(graph).filter((w) => w.type === 'image')
    expect(forImage.map((w) => [w.kind, refText(w.from)])).toEqual([
      ['suggestion', 'camera.left'],
      ['suggestion', 'camera.right'],
    ])
  })

  it('lists all compatible pairs for layout, whether confirmed or not', () => {
    const pairs = possibleWires(graphOf(SPEC)).map((w) => `${refText(w.from)}>${refText(w.to)}`)
    expect(pairs).toEqual([
      'odometry.pose>fusion.pose_odom',
      'gps.pose>fusion.pose_odom',
      'odometry.pose>fusion.pose_gps',
      'gps.pose>fusion.pose_gps',
      'camera.left>fusion.left_img',
      'camera.right>fusion.left_img',
    ])
  })

  it('changes the layout signature with the ports, not with the wires', () => {
    const base = layoutSignature(graphOf(SPEC))
    expect(layoutSignature(graphOf(SPEC.replace('pose_gps: pose', 'pose_b: pose')))).not.toBe(base)
    expect(layoutSignature(graphOf(SPEC.replace('left_img: image', 'left_img: pose')))).not.toBe(base)
    expect(layoutSignature(graphOf(withWire('fusion.pose_gps: gps.pose')))).toBe(base)
  })
})

describe('groups', () => {
  const NODES = 'nodes:\n  a: { produces: { t: t } }\n  b: { requires: { t: t } }\n  c: { requires: { t: t } }\n'
  const messages = (text: string) =>
    parseSpec(text)
      .diagnostics.filter((d) => d.severity === 'error')
      .map((d) => d.message)

  it('reads groups in order', () => {
    const graph = parseSpec(`${NODES}groups:\n  g: [b, a]\n  empty: []\n  h:\n    - c\n`).graph!
    expect([...graph.groups]).toEqual([
      ['g', ['b', 'a']],
      ['empty', []],
      ['h', ['c']],
    ])
    expect([...groupOf(graph)]).toEqual([
      ['b', 'g'],
      ['a', 'g'],
      ['c', 'h'],
    ])
  })

  it('takes a group without a value as empty', () => {
    expect([...parseSpec(`${NODES}groups:\n  g:\n`).graph!.groups]).toEqual([['g', []]])
    expect(messages(`${NODES}groups:\n  g:\n`)).toEqual([])
  })

  it('has no groups without the section, and layout is read as before', () => {
    const graph = parseSpec(`${NODES}layout:\n  a: { x: 5, y: 6 }\n`).graph!
    expect(graph.groups.size).toBe(0)
    expect(graph.positions.get('a')).toEqual({ x: 5, y: 6 })
  })

  it('reads a grouped position as an offset from its group', () => {
    const graph = parseSpec(
      `${NODES}groups:\n  g: [a, b]\nlayout:\n  g: { x: 100, y: 50 }\n  a: { x: 0, y: 0 }\n  b: { x: 30, y: -20 }\n  c: { x: 7, y: 8 }\n`,
    ).graph!
    expect([...graph.positions]).toEqual([
      ['a', { x: 100, y: 50 }],
      ['b', { x: 130, y: 30 }],
      ['c', { x: 7, y: 8 }],
    ])
  })

  it('takes a group without a position as { x: 0, y: 0 }, and a group position alone places nothing', () => {
    expect(parseSpec(`${NODES}groups:\n  g: [a]\nlayout:\n  a: { x: 3, y: 4 }\n`).graph!.positions.get('a')).toEqual({ x: 3, y: 4 })
    expect(parseSpec(`${NODES}groups:\n  g: [a]\nlayout:\n  g: { x: 3, y: 4 }\n`).graph!.positions.size).toBe(0)
  })

  it('reports what is wrong with a group and uses the rest', () => {
    const text = `${NODES}groups:\n  g: [a, nobody, a]\n  h: [a, b]\n  c: [b]\n  bad: 5\n`
    expect(messages(text)).toEqual([
      '`nobody` is not a node.',
      '`a` is already in group `g`.',
      '`a` is already in group `g`.',
      '`c` is also a node. A group needs a name of its own.',
      'A group is a list of node names, such as `[a, b]`.',
    ])
    // A group that is wrong as a whole (its name, or not a list) is left out.
    expect([...parseSpec(text).graph!.groups]).toEqual([
      ['g', ['a']],
      ['h', ['b']],
    ])
  })

  it('does not read a position for a group that is named like a node as a group position', () => {
    const graph = parseSpec(`${NODES}groups:\n  c: [a]\nlayout:\n  c: { x: 9, y: 9 }\n  a: { x: 1, y: 1 }\n`).graph!
    expect([...graph.positions]).toEqual([
      ['c', { x: 9, y: 9 }],
      ['a', { x: 1, y: 1 }],
    ])
  })

  it('rejects a groups section that is not a mapping', () => {
    expect(messages(`${NODES}groups: [a]\n`)).toEqual(['`groups` must be a mapping of group names.'])
    expect(parseSpec(`${NODES}groups: [a]\n`).graph).not.toBeNull()
  })

  it('wants plain names for groups', () => {
    expect(messages(`${NODES}groups:\n  [x]: [a]\n`)).toEqual(['A group name must be plain text.'])
  })
})
