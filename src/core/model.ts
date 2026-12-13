export interface XY {
  x: number
  y: number
}

export interface GraphNode {
  /** Types this node needs, in spec order. One input port each. */
  requires: string[]
  /** Types this node provides, in spec order. One output port each. */
  produces: string[]
}

/**
 * A parsed spec. Maps rather than plain objects, so that names such as
 * `constructor` are safe to use as node or type names.
 */
export interface Graph {
  types: Map<string, { color: string }>
  nodes: Map<string, GraphNode>
  /**
   * The confirmed producer of each input, keyed by `inputKey(node, type)`.
   * An input takes exactly one producer; an output can feed any number of inputs.
   */
  sources: Map<string, string>
  /** Saved node positions. Empty means the layout is fully automatic. */
  positions: Map<string, XY>
}

export interface WireRef {
  from: string
  to: string
  type: string
}

export interface Wire extends WireRef {
  id: string
  /** `confirmed` is written in the spec; `suggestion` is a matching producer not chosen yet. */
  kind: 'confirmed' | 'suggestion'
}

export const inputKey = (node: string, type: string) => `${node}\n${type}`

export const emptyGraph = (): Graph => ({
  types: new Map(),
  nodes: new Map(),
  sources: new Map(),
  positions: new Map(),
})

/** Nodes that could feed `type` into `node`: every other node that produces it. */
export function candidatesFor(graph: Graph, node: string, type: string): string[] {
  const result: string[] = []
  for (const [name, def] of graph.nodes) {
    if (name !== node && def.produces.includes(type)) result.push(name)
  }
  return result
}

/** One confirmed wire per connected input, plus one suggestion per candidate for every open input. */
export function deriveWires(graph: Graph): Wire[] {
  const wires: Wire[] = []
  for (const [node, def] of graph.nodes) {
    for (const type of def.requires) {
      const source = graph.sources.get(inputKey(node, type))
      const kind = source === undefined ? 'suggestion' : 'confirmed'
      const froms = source === undefined ? candidatesFor(graph, node, type) : [source]
      for (const from of froms) {
        wires.push({ id: `${kind}|${from}|${node}|${type}`, kind, from, to: node, type })
      }
    }
  }
  return wires
}

/**
 * Every type-compatible producer/consumer pair, confirmed or not. The layout
 * uses these so that confirming or removing a wire never moves the nodes.
 */
export function possibleWires(graph: Graph): WireRef[] {
  const wires: WireRef[] = []
  for (const [node, def] of graph.nodes) {
    for (const type of def.requires) {
      for (const from of candidatesFor(graph, node, type)) wires.push({ from, to: node, type })
    }
  }
  return wires
}

/** Changes only when nodes or their ports change, i.e. when a new layout is warranted. */
export function layoutSignature(graph: Graph): string {
  return JSON.stringify([...graph.nodes].map(([name, def]) => [name, def.requires, def.produces]))
}
