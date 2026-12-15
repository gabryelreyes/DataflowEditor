import type { XYPosition } from '@xyflow/react'

export interface LayoutPort {
  id: string
  side: 'WEST' | 'EAST'
  /** Port centre, relative to the node's top-left corner. */
  x: number
  y: number
}

export interface LayoutNode {
  id: string
  width: number
  height: number
  ports: LayoutPort[]
}

export interface LayoutEdge {
  id: string
  fromPort: string
  toPort: string
}

/** Left-to-right layered layout that respects where each port sits on its node. */
export async function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
): Promise<Map<string, XYPosition>> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const elk = new ELK()

  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '34',
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.semiInteractive': 'false',
    },
    children: nodes.map((node) => ({
      id: node.id,
      width: node.width,
      height: node.height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: node.ports.map((port) => ({
        id: port.id,
        x: port.x,
        y: port.y,
        width: 0,
        height: 0,
        layoutOptions: { 'elk.port.side': port.side },
      })),
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      sources: [edge.fromPort],
      targets: [edge.toPort],
    })),
  })

  const positions = new Map<string, XYPosition>()
  for (const child of result.children ?? []) {
    positions.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 })
  }
  return positions
}

// --- keeping nodes off wires ------------------------------------------------------
// The layered layout reserves a lane for every wire, but the canvas draws each
// wire as one curve from port to port, which can run straight through a node in
// a layer between the two. This pass moves nodes up or down, off those curves.

/** Room kept between a node and a wire that passes it. */
const WIRE_MARGIN = 12
/** Room kept between a node that is moved and its neighbours. */
const NODE_GAP = 20
/** Nodes are tried this far apart, further and further from where they are. */
const STEP = 12
const MAX_ROUNDS = 6
/** Straight pieces a wire is cut into to find where it passes a node. */
const SEGMENTS = 32
/**
 * Checks of a node against a wire the pass may make before it settles for what
 * it has, so a diagram too dense to untangle cannot hold up the page.
 */
const WORK_LIMIT = 4_000_000

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface PortAt {
  node: string
  port: LayoutPort
}

/**
 * A wire where it passes the column of a node that is not one of its ends.
 * Nodes never move sideways, so the stretch of the wire in that column is
 * always the same one; only its height changes.
 */
interface Passage {
  from: PortAt
  to: PortAt
  node: string
  /** How far the wire has come from the height of its output (0) to that of its input (1): lowest and highest in the column. */
  lo: number
  hi: number
}

/**
 * Best effort at a layout in which no node covers a wire. A node may only sit
 * on the wires that start or end at it; wires may cross each other freely.
 *
 * Nodes move up or down only, so the left-to-right order of the layout is
 * kept, and never onto another node. Nodes that sit on a wire are moved first,
 * then nodes whose own wires run over others. What cannot be solved in a few
 * rounds is left as it is. With `movable`, only those nodes move.
 */
export function clearWires(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, XYPosition>,
  movable?: ReadonlySet<string>,
): Map<string, XYPosition> {
  const scene = new Scene(nodes, edges, positions)
  const ids = scene.ids.filter((id) => !movable || movable.has(id))
  const passes = [(id: string) => scene.wiresUnder(id, scene.y(id)), (id: string) => scene.cost(id, scene.y(id))]

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let moved = false
    for (const trouble of passes) {
      for (const id of ids) {
        if (trouble(id) === 0) continue
        const start = scene.y(id)
        let best = scene.cost(id, start)
        let target = start
        for (let distance = STEP; best > 0 && distance <= scene.reach && !scene.spent; distance += STEP) {
          for (const y of [start + distance, start - distance]) {
            if (!scene.fits(id, y)) continue
            const cost = scene.cost(id, y)
            if (cost < best) {
              best = cost
              target = y
            }
          }
        }
        if (target !== start) {
          scene.move(id, target)
          moved = true
        }
      }
    }
    if (!moved || scene.spent) break
  }
  return scene.positions
}

/** How many times a node covers a wire that is not its own. Zero is the aim of `clearWires`. */
export function countCovered(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, XYPosition>,
): number {
  const scene = new Scene(nodes, edges, positions)
  return scene.ids.reduce((sum, id) => sum + scene.wiresUnder(id, scene.y(id)), 0)
}

/** Nodes and wires at their current positions, with the questions the pass asks about them. */
class Scene {
  readonly positions = new Map<string, XYPosition>()
  readonly ids: string[]
  /** How far a node may be moved: the height of the diagram, and far enough to step past its tallest node. */
  readonly reach: number
  /** Set once the pass has done all the work it is allowed; it then stops looking for better places. */
  spent = false
  private work = 0
  private readonly sizes = new Map<string, LayoutNode>()
  /** For each node, the wires of others that pass its column. */
  private readonly passing = new Map<string, Passage[]>()
  /** For each node, where its own wires pass the columns of others. */
  private readonly reaching = new Map<string, Passage[]>()

  constructor(nodes: LayoutNode[], edges: LayoutEdge[], positions: ReadonlyMap<string, XYPosition>) {
    const ports = new Map<string, PortAt>()
    for (const node of nodes) {
      const at = positions.get(node.id)
      if (!at) continue
      this.positions.set(node.id, { ...at })
      this.sizes.set(node.id, node)
      this.passing.set(node.id, [])
      this.reaching.set(node.id, [])
      for (const port of node.ports) ports.set(port.id, { node: node.id, port })
    }
    this.ids = [...this.positions.keys()]

    for (const edge of edges) {
      const from = ports.get(edge.fromPort)
      const to = ports.get(edge.toPort)
      if (!from || !to || from.node === to.node) continue
      const fromX = this.box(from.node).x + from.port.x
      const toX = this.box(to.node).x + to.port.x
      for (const node of this.ids) {
        if (node === from.node || node === to.node) continue
        const column = grow(this.box(node), WIRE_MARGIN)
        const share = shareInColumn(fromX, toX, column.x, column.x + column.width)
        if (!share) continue
        const passage = { from, to, node, lo: share[0], hi: share[1] }
        this.passing.get(node)?.push(passage)
        this.reaching.get(from.node)?.push(passage)
        this.reaching.get(to.node)?.push(passage)
      }
    }

    const tops = this.ids.map((id) => this.y(id))
    const heights = this.ids.map((id) => this.box(id).height)
    const bottoms = tops.map((top, index) => top + (heights[index] ?? 0))
    this.reach =
      this.ids.length === 0 ? 0 : Math.max(...bottoms) - Math.min(...tops) + 2 * (Math.max(...heights) + NODE_GAP)
  }

  y(id: string): number {
    return this.positions.get(id)?.y ?? 0
  }

  move(id: string, y: number) {
    const at = this.positions.get(id)
    if (at) at.y = y
  }

  /** Everything wrong with `id` at height `y`: the wires under it, and the nodes under its own wires. */
  cost(id: string, y: number): number {
    return this.wiresUnder(id, y) + this.count(this.reaching.get(id), id, y)
  }

  /** Wires of other nodes that `id` would cover at height `y`. */
  wiresUnder(id: string, y: number): number {
    return this.count(this.passing.get(id), id, y)
  }

  /** True when `id` at height `y` keeps its distance from every other node. */
  fits(id: string, y: number): boolean {
    const box = grow({ ...this.box(id), y }, NODE_GAP)
    return this.ids.every((other) => other === id || !overlap(box, this.box(other)))
  }

  /** Passages in which the node covers the wire, with node `moved` at height `y` instead of where it is. */
  private count(passages: Passage[] | undefined, moved: string, y: number): number {
    if (!passages) return 0
    this.work += passages.length
    if (this.work > WORK_LIMIT) this.spent = true

    const top = (id: string) => (id === moved ? y : this.y(id))
    let count = 0
    for (const { from, to, node, lo, hi } of passages) {
      const start = top(from.node) + from.port.y
      const rise = top(to.node) + to.port.y - start
      const a = start + rise * lo
      const b = start + rise * hi
      const above = top(node) - WIRE_MARGIN
      const below = top(node) + (this.sizes.get(node)?.height ?? 0) + WIRE_MARGIN
      if (Math.min(a, b) < below && Math.max(a, b) > above) count++
    }
    return count
  }

  private box(id: string): Box {
    const at = this.positions.get(id)
    const size = this.sizes.get(id)
    return { x: at?.x ?? 0, y: at?.y ?? 0, width: size?.width ?? 0, height: size?.height ?? 0 }
  }
}

/**
 * The stretch of a wire between `left` and `right`, as how far it has come
 * from the height of its start (0) to the height of its end (1): the lowest
 * and the highest share in that stretch. Null when the wire never gets there.
 *
 * The wire is the curve the canvas draws: React Flow's `getBezierPath` with its
 * default curvature, leaving to the right and arriving from the left. Its
 * height is `start + (end - start) * share`, whatever the two heights are.
 */
function shareInColumn(fromX: number, toX: number, left: number, right: number): [number, number] | null {
  const distance = toX - fromX
  const pull = distance >= 0 ? 0.5 * distance : 6.25 * Math.sqrt(-distance)
  const xAt = (t: number) => {
    const u = 1 - t
    return u * u * u * fromX + 3 * u * u * t * (fromX + pull) + 3 * u * t * t * (toX - pull) + t * t * t * toX
  }
  const shareAt = (t: number) => t * t * (3 - 2 * t)

  let lo = Infinity
  let hi = -Infinity
  let x0 = xAt(0)
  for (let i = 1; i <= SEGMENTS; i++) {
    const x1 = xAt(i / SEGMENTS)
    // The part of this piece that is inside the column, from `enter` to `leave` along it.
    let enter = 0
    let leave = 1
    if (x0 === x1) {
      if (x0 <= left || x0 >= right) leave = 0
    } else {
      const atLeft = (left - x0) / (x1 - x0)
      const atRight = (right - x0) / (x1 - x0)
      enter = Math.max(0, Math.min(atLeft, atRight))
      leave = Math.min(1, Math.max(atLeft, atRight))
    }
    if (enter < leave) {
      lo = Math.min(lo, shareAt((i - 1 + enter) / SEGMENTS))
      hi = Math.max(hi, shareAt((i - 1 + leave) / SEGMENTS))
    }
    x0 = x1
  }
  return lo <= hi ? [lo, hi] : null
}

const grow = (box: Box, by: number): Box => ({
  x: box.x - by,
  y: box.y - by,
  width: box.width + 2 * by,
  height: box.height + 2 * by,
})

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
