import type { XYPosition } from '@xyflow/react'
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import { FRAME_PADDING, FRAME_TITLE, frameBox, type Box } from './frames'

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

/** Group name → the nodes in it. Names without a node, and nodes named twice, are ignored. */
export type LayoutGroups = ReadonlyMap<string, readonly string[]>

const LAYERED = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.spacing.nodeNode': '34',
  'elk.layered.spacing.nodeNodeBetweenLayers': '110',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.crossingMinimization.semiInteractive': 'false',
}

/** Room a group needs around its nodes for its frame. */
const FRAME_ROOM = `[top=${FRAME_PADDING + FRAME_TITLE},left=${FRAME_PADDING},bottom=${FRAME_PADDING},right=${FRAME_PADDING}]`

/** A group as one unit of the layout. Node names have no dot, so this is never one of them. */
const blockId = (group: string) => `group.${group}`

/**
 * Left-to-right layered layout that respects where each port sits on its node.
 * The nodes of a group are kept together, with room for its frame, and no
 * other node is placed in that room.
 */
export async function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  groups: LayoutGroups = new Map(),
): Promise<Map<string, XYPosition>> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const elk = new ELK()

  const leaf = (node: LayoutNode): ElkNode => ({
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
  })

  // A group is a node with its nodes inside. Each takes the place of its first node in the order.
  const groupOf = teamOf(nodes, groups)
  const blocks = new Map<string, { children: ElkNode[]; edges: ElkExtendedEdge[] }>()
  const children: ElkNode[] = []
  const portGroup = new Map<string, string>()
  for (const node of nodes) {
    const group = groupOf.get(node.id)
    if (group === undefined) {
      children.push(leaf(node))
      continue
    }
    let block = blocks.get(group)
    if (!block) {
      block = { children: [], edges: [] }
      blocks.set(group, block)
      children.push({
        id: blockId(group),
        layoutOptions: { ...LAYERED, 'elk.padding': FRAME_ROOM },
        children: block.children,
        edges: block.edges,
      })
    }
    block.children.push(leaf(node))
    for (const port of node.ports) portGroup.set(port.id, group)
  }

  // An edge belongs to the innermost node that holds both its ends.
  const outer: ElkExtendedEdge[] = []
  for (const edge of edges) {
    const from = portGroup.get(edge.fromPort)
    const inside = from !== undefined && from === portGroup.get(edge.toPort) ? blocks.get(from) : undefined
    ;(inside?.edges ?? outer).push({ id: edge.id, sources: [edge.fromPort], targets: [edge.toPort] })
  }

  const result = await elk.layout({
    id: 'root',
    layoutOptions: blocks.size > 0 ? { ...LAYERED, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : LAYERED,
    children,
    edges: outer,
  })

  const positions = new Map<string, XYPosition>()
  for (const child of result.children ?? []) {
    const at = { x: child.x ?? 0, y: child.y ?? 0 }
    if (!child.children) positions.set(child.id, at)
    // What is inside a group is placed relative to the group.
    for (const inner of child.children ?? []) {
      positions.set(inner.id, { x: at.x + (inner.x ?? 0), y: at.y + (inner.y ?? 0) })
    }
  }
  return positions
}

/** The group of each node that is in one. */
function teamOf(nodes: LayoutNode[], groups: LayoutGroups): Map<string, string> {
  const known = new Set(nodes.map((node) => node.id))
  const result = new Map<string, string>()
  for (const [group, members] of groups) {
    for (const member of members) if (known.has(member) && !result.has(member)) result.set(member, group)
  }
  return result
}

/**
 * What the layered layout leaves to be desired for wires drawn as curves from
 * port to port: columns move apart where a bundle of wires would otherwise run
 * too steep to tell its wires apart, then nodes move off the wires of others.
 * Done twice, as each step changes what the other one sees.
 *
 * Nodes move off wires in two steps, so that the frame of a group never comes
 * to lie over anything else: first each group as one block, among the nodes
 * that are in no group, which keeps a group as it is where that is enough; then
 * the nodes inside each group, with the rest of the diagram making room where a
 * group grows. Best effort: a wire may still cross a frame, or a node in one.
 */
export function tidyLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, XYPosition>,
  groups: LayoutGroups = new Map(),
): Map<string, XYPosition> {
  const placed = nodes.filter((node) => positions.has(node.id))
  const groupOf = teamOf(placed, groups)
  const teams = new Map<string, LayoutNode[]>()
  for (const node of placed) {
    const group = groupOf.get(node.id)
    if (group !== undefined) teams.set(group, [...(teams.get(group) ?? []), node])
  }

  let result = new Map(positions)
  for (let round = 0; round < 2; round++) {
    // Columns only ever move apart, which keeps what is beside a frame beside it.
    result = spreadColumns(nodes, edges, result)
    if (teams.size === 0) {
      result = clearWires(nodes, edges, result)
    } else {
      result = clearInside(placed, edges, clearBlocks(placed, edges, result, teams), teams)
    }
  }
  return result
}

// --- groups -------------------------------------------------------------------

type Teams = ReadonlyMap<string, LayoutNode[]>
type Places = ReadonlyMap<string, XYPosition>

function frameOf(members: LayoutNode[], positions: Places): Box | null {
  return frameBox(
    members.flatMap((node) => {
      const at = positions.get(node.id)
      return at ? [{ x: at.x, y: at.y, width: node.width, height: node.height }] : []
    }),
  )
}

/**
 * Moves the nodes of each group off the wires, without leaving the group.
 * Where that makes a frame taller, everything above it moves up and everything
 * below it moves down by as much: a band of room across the whole diagram, so
 * that nothing ends up under the frame. What is beside the frame stays.
 */
function clearInside(nodes: LayoutNode[], edges: LayoutEdge[], positions: Places, teams: Teams): Map<string, XYPosition> {
  const result = new Map(positions)
  for (const [group, members] of teams) {
    const before = frameOf(members, result)
    if (!before) continue
    const ids = new Set(members.map((node) => node.id))
    const inner = clearWires(nodes, edges, result, ids, ids)
    const after = frameOf(members, inner)
    if (!after) continue

    const up = Math.max(0, before.y - after.y)
    const down = Math.max(0, after.y + after.height - (before.y + before.height))
    const bottom = before.y + before.height
    const shift = (box: Box) => (box.y + box.height <= before.y ? -up : box.y >= bottom ? down : 0)
    // Every other group moves as a whole, by where its frame is.
    const shiftOf = new Map<string, number>()
    for (const [other, others] of teams) {
      const frame = other === group ? null : frameOf(others, result)
      if (frame) for (const node of others) shiftOf.set(node.id, shift(frame))
    }
    for (const node of nodes) {
      const at = result.get(node.id)
      const moved = inner.get(node.id)
      if (!at) continue
      if (ids.has(node.id)) {
        if (moved) result.set(node.id, moved)
      } else {
        const by = shiftOf.get(node.id) ?? shift({ ...at, width: node.width, height: node.height })
        if (by !== 0) result.set(node.id, { x: at.x, y: at.y + by })
      }
    }
  }
  return result
}

/** Moves each group as one block, and the nodes that are in no group, off the wires that pass them. */
function clearBlocks(nodes: LayoutNode[], edges: LayoutEdge[], positions: Places, teams: Teams): Map<string, XYPosition> {
  const grouped = new Set<string>()
  const units: LayoutNode[] = []
  const start = new Map<string, XYPosition>()
  for (const [group, members] of teams) {
    const frame = frameOf(members, positions)
    if (!frame) continue
    // The block has the ports of its nodes, where they are in the frame.
    const ports = members.flatMap((node) => {
      const at = positions.get(node.id) ?? { x: 0, y: 0 }
      return node.ports.map((port) => ({ ...port, x: at.x - frame.x + port.x, y: at.y - frame.y + port.y }))
    })
    units.push({ id: blockId(group), width: frame.width, height: frame.height, ports })
    start.set(blockId(group), { x: frame.x, y: frame.y })
    for (const node of members) grouped.add(node.id)
  }
  for (const node of nodes) {
    const at = positions.get(node.id)
    if (grouped.has(node.id) || !at) continue
    units.push(node)
    start.set(node.id, at)
  }

  const moved = clearWires(units, edges, start)
  const result = new Map(positions)
  for (const node of nodes) {
    const at = moved.get(node.id)
    if (!grouped.has(node.id) && at) result.set(node.id, at)
  }
  for (const [group, members] of teams) {
    const from = start.get(blockId(group))
    const to = moved.get(blockId(group))
    if (!from || !to) continue
    for (const node of members) {
      const at = positions.get(node.id)
      if (at) result.set(node.id, { x: at.x, y: at.y + to.y - from.y })
    }
  }
  return result
}

// --- room for bundles of wires --------------------------------------------------
// The layout keeps every pair of columns the same distance apart. Wires that
// leave one node side by side and have a long way up or down then all turn
// steep in that short distance, and run so close together that they look like
// one. A wire is only as steep as its rise is long compared to its run, so the
// columns are moved apart until such wires have run enough.

/** Run a wire needs for each pixel it rises or falls, when another runs along it: keeps wires from neighbouring ports about 8px apart. */
const RUN_PER_RISE = 0.7
/** No wire is given more run than this, however far it rises. */
const MAX_RUN = 460

/**
 * Moves the columns of a left-to-right layout apart where two or more wires
 * from one node, or to one node, cross to the next column steeply in the same
 * direction. A lone steep wire is easy to follow and changes nothing. Nodes
 * keep their height and their order; columns are only ever moved to the right.
 */
export function spreadColumns(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, XYPosition>,
): Map<string, XYPosition> {
  const placed = nodes.filter((node) => positions.has(node.id))
  const left = (node: LayoutNode) => positions.get(node.id)?.x ?? 0

  // A column is a run of nodes that overlap sideways.
  const columnOf = new Map<string, number>()
  let column = -1
  let right = -Infinity
  for (const node of [...placed].sort((a, b) => left(a) - left(b))) {
    if (left(node) >= right) column++
    right = Math.max(right, left(node) + node.width)
    columnOf.set(node.id, column)
  }

  const ports = new Map<string, PortAt>()
  for (const node of placed) for (const port of node.ports) ports.set(port.id, { node: node.id, port })
  const end = ({ node, port }: PortAt) => {
    const at = positions.get(node)
    return { x: (at?.x ?? 0) + port.x, y: (at?.y ?? 0) + port.y }
  }

  // For each bundle, how much run each of its wires lacks. A bundle is the
  // wires that leave a node, or arrive at one, for the next column and go the
  // same way, up or down.
  const bundles = new Map<string, { gap: number; lacks: number[] }>()
  for (const edge of edges) {
    const from = ports.get(edge.fromPort)
    const to = ports.get(edge.toPort)
    const gap = from && columnOf.get(from.node)
    if (!from || !to || gap === undefined || columnOf.get(to.node) !== gap + 1) continue
    const run = end(to).x - end(from).x
    const rise = end(to).y - end(from).y
    const lack = Math.min(RUN_PER_RISE * Math.abs(rise), MAX_RUN) - run
    for (const key of [`out\n${from.node}`, `in\n${to.node}`]) {
      const id = `${key}\n${rise > 0 ? 'down' : 'up'}`
      const bundle = bundles.get(id) ?? { gap, lacks: [] }
      bundle.lacks.push(lack)
      bundles.set(id, bundle)
    }
  }

  /** How much wider the gap after each column has to get. */
  const widen: number[] = []
  for (const { gap, lacks } of bundles.values()) {
    // The second steepest: it takes two steep wires to make a bundle hard to read.
    const lack = lacks.sort((a, b) => b - a)[1]
    if (lack !== undefined && lack > (widen[gap] ?? 0)) widen[gap] = Math.ceil(lack)
  }

  const result = new Map<string, XYPosition>()
  for (const node of placed) {
    const at = positions.get(node.id)
    const own = columnOf.get(node.id) ?? 0
    let shift = 0
    for (let gap = 0; gap < own; gap++) shift += widen[gap] ?? 0
    if (at) result.set(node.id, { x: at.x + shift, y: at.y })
  }
  return result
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
 * rounds is left as it is. With `movable`, only those nodes move. With `solid`,
 * only those nodes take up room: the others are there for their wires alone,
 * and may be covered by a node or a wire.
 */
export function clearWires(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  positions: ReadonlyMap<string, XYPosition>,
  movable?: ReadonlySet<string>,
  solid?: ReadonlySet<string>,
): Map<string, XYPosition> {
  const scene = new Scene(nodes, edges, positions, solid)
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

  /** The nodes that take up room. */
  private readonly solid: string[]

  constructor(
    nodes: LayoutNode[],
    edges: LayoutEdge[],
    positions: ReadonlyMap<string, XYPosition>,
    solid?: ReadonlySet<string>,
  ) {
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
    this.solid = this.ids.filter((id) => !solid || solid.has(id))

    for (const edge of edges) {
      const from = ports.get(edge.fromPort)
      const to = ports.get(edge.toPort)
      if (!from || !to || from.node === to.node) continue
      const fromX = this.box(from.node).x + from.port.x
      const toX = this.box(to.node).x + to.port.x
      for (const node of this.solid) {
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
    return this.solid.every((other) => other === id || !overlap(box, this.box(other)))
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
