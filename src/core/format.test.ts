import { describe, expect, it } from 'vitest'
import { SAMPLE_YAML, STARTER_YAML } from '../sample'
import { HELP_TOPICS } from '../syntax-help'
import { deleteSelection, setSource, writeLayout } from './edit'
import { formatSpec } from './format'
import { groupNodes, joinGroup } from './group-edit'
import type { Graph, Port } from './model'
import { parseSpec, type Diagnostic } from './parse'

const MESSY = `# top comment

types:
  imu_data:     { color: "#4fc3f7" }
  gps_fix:      {color: "#81c784"}


nodes:
  imu:           { produces: { imu_data: imu_data } }
  gps: {produces: {gps_fix: gps_fix,other: other}}

  odometry:
      requires:
          wheel_ticks:   wheel_encoder
          imu_data:              # open
      produces: { pose: pose }
  lister:
    requires:
    - a   # first
    - b
`

const CLEAN = `# top comment

types:
  imu_data: { color: "#4fc3f7" }
  gps_fix: { color: "#81c784" }

nodes:
  imu: { produces: { imu_data: imu_data } }
  gps: { produces: { gps_fix: gps_fix, other: other } }

  odometry:
    requires:
      imu_data: # open
      wheel_ticks: wheel_encoder
    produces: { pose: pose }
  lister:
    requires:
      - a # first
      - b
`

const sorted = (ports: Port[]) => [...ports].sort((a, b) => a.name.localeCompare(b.name))

describe('formatSpec', () => {
  it('normalises indentation and spacing and sorts the ports, keeping comments and blank lines', () => {
    expect(formatSpec(MESSY)).toBe(CLEAN)
  })

  it('leaves formatted text unchanged', () => {
    expect(formatSpec(CLEAN)).toBe(CLEAN)
  })

  it('does not change what the spec means', () => {
    const before = parseSpec(MESSY)
    const after = parseSpec(formatSpec(MESSY)!)
    // Same nodes in the same order, each with the same ports in whatever order.
    const nodes = (graph: Graph) =>
      [...graph.nodes].map(([name, def]) => [name, sorted(def.requires), sorted(def.produces)])
    expect(nodes(after.graph!)).toEqual(nodes(before.graph!))
    expect([...after.graph!.sources]).toEqual([...before.graph!.sources])
    // Problems are listed in text order, which follows the ports.
    const messages = (diagnostics: Diagnostic[]) => diagnostics.map((d) => d.message).sort()
    expect(messages(after.diagnostics)).toEqual(messages(before.diagnostics))
  })

  it('refuses text with syntax errors', () => {
    expect(formatSpec('nodes:\n  a: ]\n')).toBeNull()
  })

  it('handles an empty or comment-only document', () => {
    expect(formatSpec('')).toBe('')
    expect(formatSpec('# nothing yet\n')).toBe('# nothing yet\n')
  })

  it('handles nested and empty one-line collections', () => {
    const text = 'nodes:\n  a: {requires: {t: b}, produces: []}\n  b: {produces: [ t ]}\n'
    expect(formatSpec(text)).toBe('nodes:\n  a: { requires: { t: b }, produces: [] }\n  b: { produces: [t] }\n')
  })

  it('sorts the inputs and the outputs of each node by name', () => {
    const text = `nodes:
  mixer:
    requires: { in10: t, b: u, in2: t, A: u }
    produces:
      zoom: t
      left: u
`
    expect(formatSpec(text)).toBe(`nodes:
  mixer:
    requires: { A: u, b: u, in2: t, in10: t }
    produces:
      left: u
      zoom: t
`)
  })

  it('moves a comment with its port and leaves blank lines where they were', () => {
    const text = `nodes:
  mixer:
    requires:
      # the main one
      main: t # hot

      aux: t # cold
      # spare, not wired
      spare: t
    produces: { out: t, err: e } # both
`
    expect(formatSpec(text)).toBe(`nodes:
  mixer:
    requires:
      aux: t # cold

      # the main one
      main: t # hot
      # spare, not wired
      spare: t
    produces: { err: e, out: t } # both
`)
  })

  it('sorts nothing but ports', () => {
    const text = `types:
  z: { color: "#ffffff" }
  a: { color: "#000000" }

nodes:
  sink: { requires: { z: z, a: a } }
  source: { produces: { z: z, a: a } }

wires:
  sink.z: source.z
  sink.a: source.a

layout:
  source: { x: 0, y: 0 }
  sink: { x: 300, y: 0 }
`
    const formatted = formatSpec(text)!
    expect(formatted).toBe(
      text
        .replace('requires: { z: z, a: a }', 'requires: { a: a, z: z }')
        .replace('produces: { z: z, a: a }', 'produces: { a: a, z: z }'),
    )
    const graph = parseSpec(formatted).graph!
    expect([...graph.sources]).toEqual([...parseSpec(text).graph!.sources])
    expect(graph.nodes.get('sink')!.requires.map((port) => port.name)).toEqual(['a', 'z'])
  })

  it('the built-in documents and the help examples are already formatted', () => {
    expect(formatSpec(SAMPLE_YAML)).toBe(SAMPLE_YAML)
    expect(formatSpec(STARTER_YAML)).toBe(STARTER_YAML)
    for (const topic of HELP_TOPICS) {
      if (topic.example) expect(formatSpec(`${topic.example}\n`)).toBe(`${topic.example}\n`)
    }
  })

  it('what the canvas writes is already formatted', () => {
    const wired = setSource(CLEAN, {
      from: { node: 'imu', port: 'imu_data' },
      to: { node: 'odometry', port: 'imu_data' },
    })!
    expect(wired).toContain('\nwires:\n  odometry.imu_data: imu.imu_data\n')
    expect(formatSpec(wired)).toBe(wired)
    const placed = writeLayout(wired, new Map([['imu', { x: 1, y: 2 }]]))!
    expect(formatSpec(placed)).toBe(placed)
    const smaller = deleteSelection(placed, { nodes: ['gps', 'lister'], inputs: [] })!
    expect(formatSpec(smaller)).toBe(smaller)
  })

  it('what the canvas writes about groups is already formatted', () => {
    const grouped = groupNodes(CLEAN, ['imu', 'odometry'])!
    expect(grouped).toContain('\ngroups:\n  group1: [imu, odometry]\n')
    expect(formatSpec(grouped)).toBe(grouped)
    const joined = joinGroup(grouped, 'group1', ['gps'])!
    expect(joined).toContain('  group1: [imu, odometry, gps]\n')
    expect(formatSpec(joined)).toBe(joined)
    const placed = writeLayout(joined, new Map([['imu', { x: 1, y: 2 }], ['gps', { x: 30, y: 0 }]]))!
    expect(placed).toContain('\nlayout:\n  group1: { x: 1, y: 0 }\n  imu: { x: 0, y: 2 }\n  gps: { x: 29, y: 0 }\n')
    expect(formatSpec(placed)).toBe(placed)
  })
})
