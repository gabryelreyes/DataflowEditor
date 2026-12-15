import { describe, expect, it } from 'vitest'
import { possibleWires } from './core/model'
import { parseSpec } from './core/parse'
import {
  clearWires,
  countCovered,
  layoutGraph,
  spreadColumns,
  tidyLayout,
  type LayoutEdge,
  type LayoutNode,
} from './layout'
import { SAMPLE_YAML } from './sample'

const WIDTH = 100
const HEIGHT = 40

/** A node with one input half-way down its left side and one output opposite. */
const node = (id: string): LayoutNode => ({
  id,
  width: WIDTH,
  height: HEIGHT,
  ports: [
    { id: `${id}.in`, side: 'WEST', x: 0, y: HEIGHT / 2 },
    { id: `${id}.out`, side: 'EAST', x: WIDTH, y: HEIGHT / 2 },
  ],
})
const wire = (from: string, to: string): LayoutEdge => ({ id: `${from}>${to}`, fromPort: `${from}.out`, toPort: `${to}.in` })
const at = (places: Record<string, [number, number]>) =>
  new Map(Object.entries(places).map(([id, [x, y]]) => [id, { x, y }]))

function overlapping(nodes: LayoutNode[], positions: ReadonlyMap<string, { x: number; y: number }>): number {
  let count = 0
  for (const a of nodes) {
    for (const b of nodes) {
      const p = positions.get(a.id)!
      const q = positions.get(b.id)!
      if (a.id < b.id && p.x < q.x + b.width && q.x < p.x + a.width && p.y < q.y + b.height && q.y < p.y + a.height) count++
    }
  }
  return count
}

describe('clearWires', () => {
  const nodes = [node('a'), node('b'), node('c')]
  const wires = [wire('a', 'b')]
  // c sits in the middle of the straight wire from a to b.
  const blocked = at({ a: [0, 0], b: [600, 0], c: [250, 0] })

  it('moves a node off a wire that is not its own', () => {
    expect(countCovered(nodes, wires, blocked)).toBe(1)
    const result = clearWires(nodes, wires, blocked)
    expect(countCovered(nodes, wires, result)).toBe(0)
    expect(result.get('a')).toEqual({ x: 0, y: 0 })
    expect(result.get('b')).toEqual({ x: 600, y: 0 })
    expect(result.get('c')!.x).toBe(250)
    expect(Math.abs(result.get('c')!.y)).toBeLessThan(HEIGHT * 2)
  })

  it('leaves a layout without covered wires as it is', () => {
    const clean = at({ a: [0, 0], b: [600, 0], c: [250, 200] })
    expect(clearWires(nodes, wires, clean)).toEqual(clean)
  })

  it('does not count the wires of the node itself', () => {
    const chain = [wire('a', 'c'), wire('c', 'b')]
    expect(countCovered(nodes, chain, blocked)).toBe(0)
    expect(clearWires(nodes, chain, blocked)).toEqual(blocked)
  })

  it('does not put a node on another node', () => {
    const crowd = [...nodes, node('d'), node('e')]
    const positions = at({ a: [0, 0], b: [600, 0], c: [250, 0], d: [250, 60], e: [250, -60] })
    const result = clearWires(crowd, wires, positions)
    expect(countCovered(crowd, wires, result)).toBe(0)
    expect(overlapping(crowd, result)).toBe(0)
  })

  it('moves only the nodes it is allowed to', () => {
    const result = clearWires(nodes, wires, blocked, new Set(['a']))
    expect(countCovered(nodes, wires, result)).toBe(0)
    expect(result.get('b')).toEqual(blocked.get('b'))
    expect(result.get('c')).toEqual(blocked.get('c'))
    expect(result.get('a')!.y).not.toBe(0)

    expect(clearWires(nodes, wires, blocked, new Set())).toEqual(blocked)
  })

  it('ignores wires to ports it does not know', () => {
    expect(clearWires(nodes, [wire('a', 'nowhere')], blocked)).toEqual(blocked)
  })
})

describe('spreadColumns', () => {
  /** A node with `count` outputs on its right side and as many inputs on its left, 20 apart. */
  const hub = (id: string, count: number): LayoutNode => ({
    id,
    width: WIDTH,
    height: 20 * count + 20,
    ports: Array.from({ length: count }, (_, row) => [
      { id: `${id}.in${row}`, side: 'WEST' as const, x: 0, y: 20 + 20 * row },
      { id: `${id}.out${row}`, side: 'EAST' as const, x: WIDTH, y: 20 + 20 * row },
    ]).flat(),
  })
  const link = (from: string, to: string, row: number): LayoutEdge => ({
    id: `${from}>${to}:${row}`,
    fromPort: `${from}.out${row}`,
    toPort: `${to}.in${row}`,
  })
  const hubs = [hub('a', 3), hub('b', 3), hub('c', 3)]
  // b is one column on, 400 further down; c another column on, level with b.
  const steep = at({ a: [0, 0], b: [200, 400], c: [400, 400] })
  const bundle = [link('a', 'b', 0), link('a', 'b', 1), link('a', 'b', 2)]

  it('moves the columns apart where several wires cross steeply side by side', () => {
    const result = spreadColumns(hubs, bundle, steep)
    // 400 down takes 280 of run; the wires had 100.
    expect(result.get('a')).toEqual({ x: 0, y: 0 })
    expect(result.get('b')).toEqual({ x: 380, y: 400 })
    expect(result.get('c')).toEqual({ x: 580, y: 400 })
  })

  it('leaves a lone steep wire alone', () => {
    expect(spreadColumns(hubs, [link('a', 'b', 0)], steep)).toEqual(steep)
  })

  it('leaves wires that are flat enough alone', () => {
    const flat = at({ a: [0, 0], b: [200, 100], c: [400, 100] })
    expect(spreadColumns(hubs, bundle, flat)).toEqual(flat)
  })

  it('counts wires from one node to several, and from several to one', () => {
    const fan = [hub('a', 3), hub('b', 1), hub('c', 1), hub('d', 3)]
    const places = at({ a: [0, 0], b: [200, 300], c: [200, 400], d: [400, 800] })
    const out = [link('a', 'b', 0), { id: 'a>c', fromPort: 'a.out1', toPort: 'c.in0' }]
    expect(spreadColumns(fan, out, places).get('b')!.x).toBeGreaterThan(200)
    const into = [{ id: 'b>d', fromPort: 'b.out0', toPort: 'd.in0' }, { id: 'c>d', fromPort: 'c.out0', toPort: 'd.in1' }]
    const result = spreadColumns(fan, into, places)
    expect(result.get('b')!.x).toBe(200)
    expect(result.get('d')!.x).toBeGreaterThan(400)
  })

  it('does not count wires going opposite ways as a bundle', () => {
    const fan = [hub('a', 2), hub('b', 1), hub('c', 1)]
    const places = at({ a: [0, 400], b: [200, 0], c: [200, 800] })
    const wires = [link('a', 'b', 0), { id: 'a>c', fromPort: 'a.out1', toPort: 'c.in0' }]
    expect(spreadColumns(fan, wires, places)).toEqual(places)
  })

  it('stops at a largest distance, however far the wires fall', () => {
    const far = at({ a: [0, 0], b: [200, 5000], c: [400, 5000] })
    expect(spreadColumns(hubs, bundle, far).get('b')!.x).toBe(100 + 460)
  })
})

describe('layoutGraph with tidyLayout', () => {
  it('leaves no node of the sample diagram on a wire', async () => {
    const graph = parseSpec(SAMPLE_YAML).graph!
    // Roughly what the canvas measures: a title bar, then one row per port.
    const sizes: LayoutNode[] = [...graph.nodes].map(([id, def]) => ({
      id,
      width: 220,
      height: 46 + 24 * Math.max(def.requires.length, def.produces.length),
      ports: [
        ...def.requires.map((port, row) => ({ id: `${id}.in.${port.name}`, side: 'WEST' as const, x: 0, y: 50 + 24 * row })),
        ...def.produces.map((port, row) => ({ id: `${id}.out.${port.name}`, side: 'EAST' as const, x: 220, y: 50 + 24 * row })),
      ],
    }))
    const edges = possibleWires(graph).map((w, index) => ({
      id: `e${index}`,
      fromPort: `${w.from.node}.out.${w.from.port}`,
      toPort: `${w.to.node}.in.${w.to.port}`,
    }))

    const result = tidyLayout(sizes, edges, await layoutGraph(sizes, edges))
    expect(countCovered(sizes, edges, result)).toBe(0)
    expect(overlapping(sizes, result)).toBe(0)
  })
})
