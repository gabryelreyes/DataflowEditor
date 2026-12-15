export interface XY {
  x: number
  y: number
}

/** A port of a node. The type decides what it can be wired to; the name only tells ports apart. */
export interface Port {
  name: string
  type: string
}

/** A port as wires refer to it. Written `node.port` in the spec. */
export interface PortRef {
  node: string
  port: string
}

export interface GraphNode {
  /** Inputs, in spec order. Names are unique among the inputs of a node. */
  requires: Port[]
  /** Outputs, in spec order. Names are unique among the outputs of a node. */
  produces: Port[]
}

/**
 * A parsed spec. Maps rather than plain objects, so that names such as
 * `constructor` are safe to use as node or type names.
 */
export interface Graph {
  types: Map<string, { color: string }>
  nodes: Map<string, GraphNode>
  /**
   * The output wired to each input, keyed by `inputKey(node, port)`.
   * An input takes exactly one output; an output can feed any number of inputs.
   */
  sources: Map<string, PortRef>
  /**
   * Groups in spec order, each with its nodes in the order it lists them. A
   * node is in one group at most; a group is never named like a node.
   */
  groups: Map<string, string[]>
  /**
   * Saved node positions, on the canvas: a grouped node's is already worked
   * out from its group's. Empty means the layout is fully automatic.
   */
  positions: Map<string, XY>
}

export interface WireRef {
  /** The output it leaves from. */
  from: PortRef
  /** The input it arrives at. */
  to: PortRef
  type: string
}

export interface Wire extends WireRef {
  id: string
  /** `confirmed` is written in the spec; `suggestion` is a matching output not chosen yet. */
  kind: 'confirmed' | 'suggestion'
}

export const inputKey = (node: string, port: string) => `${node}\n${port}`

export const refText = (ref: PortRef) => `${ref.node}.${ref.port}`

/**
 * Reads `node.port`. The first dot separates the two, so a port name may
 * contain dots and a node name may not. Null when either part is missing.
 */
export function parseRef(text: string): PortRef | null {
  const dot = text.indexOf('.')
  if (dot <= 0 || dot === text.length - 1) return null
  return { node: text.slice(0, dot), port: text.slice(dot + 1) }
}

export function findPort(graph: Graph, ref: PortRef, side: 'requires' | 'produces'): Port | undefined {
  return graph.nodes.get(ref.node)?.[side].find((port) => port.name === ref.port)
}

export const emptyGraph = (): Graph => ({
  types: new Map(),
  nodes: new Map(),
  sources: new Map(),
  groups: new Map(),
  positions: new Map(),
})

/** The group each grouped node is in. */
export function groupOf(graph: Pick<Graph, 'groups'>): Map<string, string> {
  const result = new Map<string, string>()
  for (const [group, nodes] of graph.groups) for (const node of nodes) result.set(node, group)
  return result
}

/** Outputs that could feed an input of `type` on `node`: every output of that type on another node. */
export function candidatesFor(graph: Graph, node: string, type: string): PortRef[] {
  const result: PortRef[] = []
  for (const [name, def] of graph.nodes) {
    if (name === node) continue
    for (const port of def.produces) {
      if (port.type === type) result.push({ node: name, port: port.name })
    }
  }
  return result
}

/** One confirmed wire per connected input, plus one suggestion per candidate for every open input. */
export function deriveWires(graph: Graph): Wire[] {
  const wires: Wire[] = []
  for (const [node, def] of graph.nodes) {
    for (const input of def.requires) {
      const to = { node, port: input.name }
      const source = graph.sources.get(inputKey(node, input.name))
      const kind = source === undefined ? 'suggestion' : 'confirmed'
      const froms = source === undefined ? candidatesFor(graph, node, input.type) : [source]
      for (const from of froms) {
        wires.push({ id: `${kind}|${refText(from)}|${refText(to)}`, kind, from, to, type: input.type })
      }
    }
  }
  return wires
}

/** The inputs whose wire starts or ends at `node`: what to disconnect to leave the node without any wire. */
export function wiredInputs(graph: Graph, node: string): PortRef[] {
  const inputs: PortRef[] = []
  for (const [name, def] of graph.nodes) {
    for (const input of def.requires) {
      const source = graph.sources.get(inputKey(name, input.name))
      if (source && (name === node || source.node === node)) inputs.push({ node: name, port: input.name })
    }
  }
  return inputs
}

/** What stands out while nodes are selected. */
export interface Highlight {
  /** The selected nodes and the nodes at the other end of their wires. */
  nodes: ReadonlySet<string>
  /** Ports those wires end at, on either node, keyed by `inputKey(node, port)`. */
  inputs: ReadonlySet<string>
  outputs: ReadonlySet<string>
  /** Ids of the wires from or to a selected node, suggestions included. */
  wires: ReadonlySet<string>
}

/** The wires of the selected nodes and what they lead to. Null when nothing is selected. */
export function highlightFor(wires: readonly Wire[], selected: ReadonlySet<string>): Highlight | null {
  if (selected.size === 0) return null
  const highlight = {
    nodes: new Set(selected),
    inputs: new Set<string>(),
    outputs: new Set<string>(),
    wires: new Set<string>(),
  }
  for (const wire of wires) {
    if (!selected.has(wire.from.node) && !selected.has(wire.to.node)) continue
    highlight.wires.add(wire.id)
    highlight.nodes.add(wire.from.node).add(wire.to.node)
    highlight.outputs.add(inputKey(wire.from.node, wire.from.port))
    highlight.inputs.add(inputKey(wire.to.node, wire.to.port))
  }
  return highlight
}

/**
 * Every type-compatible output/input pair, confirmed or not. The layout
 * uses these so that confirming or removing a wire never moves the nodes.
 */
export function possibleWires(graph: Graph): WireRef[] {
  const wires: WireRef[] = []
  for (const [node, def] of graph.nodes) {
    for (const input of def.requires) {
      for (const from of candidatesFor(graph, node, input.type)) {
        wires.push({ from, to: { node, port: input.name }, type: input.type })
      }
    }
  }
  return wires
}

/** Changes only when nodes, their ports, or who is grouped with whom change, i.e. when a new layout is warranted. */
export function layoutSignature(graph: Graph): string {
  return JSON.stringify([
    [...graph.nodes].map(([name, def]) => [name, def.requires, def.produces]),
    [...graph.groups.values()],
  ])
}
