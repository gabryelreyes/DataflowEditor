import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  getViewportForBounds,
  MiniMap,
  NodeChangeset,
  Panel,
  ReactFlow,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type Node,
  type OnBeforeDelete,
  type OnEdgesChange,
  type OnNodesChange,
  type ReactFlowInstance,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FALLBACK_COLOR } from '../core/colors'
import {
  deriveWires,
  findPort,
  groupOf,
  highlightFor,
  layoutSignature,
  possibleWires,
  type Graph,
  type XY,
} from '../core/model'
import { frameAt, frameBoxes, frameGroup, frameId, routeFrameChanges, type Box } from '../frames'
import { HighlightContext, useGraph } from '../graph-context'
import { handlePort, inHandle, outHandle, UNPLACED } from '../handles'
import { clearWires, layoutGraph, tidyLayout, type LayoutEdge, type LayoutNode, type LayoutPort } from '../layout'
import { GroupFrame } from './GroupFrame'
import { PortNode } from './PortNode'
import { DragWire, WireEdge, type WireEdgeType } from './WireEdge'

// Extra room at the bottom keeps the fitted graph clear of the hint bar.
const FIT_PADDING = { top: '40px', right: '40px', bottom: '70px', left: '40px' } as const
/** Room between the legend and the nearest node when the diagram is fitted to the canvas. */
const LEGEND_GAP = 24
const MIN_ZOOM = 0.2
const MAX_ZOOM = 2

/** Wait this long after the last change to the ports before laying out again, so typing does not make nodes jump. */
const LAYOUT_DELAY_MS = 250

const nodeTypes = { port: PortNode, frame: GroupFrame }
/** A frame is a canvas node too, but not one of the diagram. */
const isFrame = (node: Node) => frameGroup(node.id) !== null
const edgeTypes = { wire: WireEdge }

interface CanvasProps {
  /** The text currently has errors, so the canvas shows the last valid version and takes no edits. */
  readOnly: boolean
  /** Whether the list of types is on the canvas. */
  showLegend: boolean
  onSavePositions: (positions: Map<string, XY>) => void
  onClearLayout: () => void
}

export function Canvas({ readOnly, showLegend, onSavePositions, onClearLayout }: CanvasProps) {
  const { graph, focusType, setFocusType, connect, remove, groupNodes, leaveGroup, joinGroup } = useGraph()
  const flow = useReactFlow()
  // The nodes of the diagram. The frames of its groups are worked out from them, further down.
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [selectedWires, setSelectedWires] = useState<ReadonlySet<string>>(new Set())
  const [selectedGroups, setSelectedGroups] = useState<ReadonlySet<string>>(new Set())
  const legend = useRef<HTMLDivElement>(null)

  /** Brings the whole diagram into view, clear of the hint bar and the legend. */
  const fitDiagram = useCallback(
    () => void flow.fitView({ padding: fitPadding(flow, legend.current), duration: 300 }),
    [flow],
  )

  // Bring the canvas nodes in line whenever the spec yields a new graph.
  const [synced, setSynced] = useState<Graph | null>(null)
  if (synced !== graph) {
    setSynced(graph)
    setNodes((current) => reconcile(current, graph, synced))
    setSelectedGroups((current) => keptGroups(current, graph, synced))
  }

  const wires = useMemo(() => deriveWires(graph), [graph])

  // Selecting nodes brings out their wires and what those lead to.
  const selectedKey = nodes
    .filter((node) => node.selected)
    .map((node) => node.id)
    .join('\n')
  const highlight = useMemo(
    () => highlightFor(wires, new Set(selectedKey === '' ? [] : selectedKey.split('\n'))),
    [wires, selectedKey],
  )

  const unplacedKey = nodes
    .filter((node) => node.className === UNPLACED)
    .map((node) => node.id)
    .join('\n')
  const edges = useMemo<WireEdgeType[]>(() => {
    const unplaced = new Set(unplacedKey === '' ? [] : unplacedKey.split('\n'))
    return wires.map((wire) => {
      const confirmed = wire.kind === 'confirmed'
      const linked = highlight !== null && highlight.wires.has(wire.id)
      const dimmed = (focusType !== null && focusType !== wire.type) || (highlight !== null && !linked)
      return {
        id: wire.id,
        type: 'wire',
        source: wire.from.node,
        target: wire.to.node,
        sourceHandle: outHandle(wire.from.port),
        targetHandle: inHandle(wire.to.port),
        data: { wire, color: graph.types.get(wire.type)?.color ?? FALLBACK_COLOR },
        className: `wire wire--${wire.kind}${dimmed ? ' is-dimmed' : ''}${linked ? ' is-linked' : ''}`,
        hidden: unplaced.has(wire.from.node) || unplaced.has(wire.to.node),
        selected: confirmed && selectedWires.has(wire.id),
        selectable: confirmed,
        deletable: confirmed && !readOnly,
        zIndex: (confirmed ? 1 : 0) + (linked ? 2 : 0),
      }
    })
  }, [wires, graph, focusType, highlight, selectedWires, unplacedKey, readOnly])

  // --- groups -------------------------------------------------------------------
  // A group shows as a frame around its nodes: a canvas node that is not kept
  // anywhere, but follows from where its nodes are. Moving it moves them.

  const frames = useMemo(() => {
    const boxes = new Map<string, Box>()
    for (const node of nodes) {
      const { width, height } = node.measured ?? {}
      if (node.className !== UNPLACED && width && height) boxes.set(node.id, { ...node.position, width, height })
    }
    return frameBoxes(boxes, graph.groups)
  }, [nodes, graph.groups])

  const shown = useMemo<Node[]>(() => {
    const frameNodes = [...frames].map(([group, box]): Node => {
      const selected = selectedGroups.has(group)
      const size = { width: box.width, height: box.height }
      return {
        id: frameId(group),
        type: 'frame',
        position: { x: box.x, y: box.y },
        // The size is handed over as measured and there are no handles to look for, so the
        // canvas takes the frame as it is. Its element stays empty-sized (the frame is drawn
        // from `data`): were it to grow and shrink with every move of a node, the canvas
        // would measure it each time, in the middle of the drag.
        measured: size,
        handles: [],
        data: size,
        selected,
        dragHandle: '.gframe__title',
        connectable: false,
        // Behind the nodes and the wires, also while selected, which lifts a node by 1000.
        zIndex: selected ? -1001 : -1,
      }
    })
    return [...frameNodes, ...nodes]
  }, [frames, selectedGroups, nodes])

  // What the buttons for groups act on: the selected nodes, in the order of the diagram.
  const selectedNodes = useMemo(() => (selectedKey === '' ? [] : selectedKey.split('\n')), [selectedKey])
  const selectedMembers = useMemo(() => {
    const grouped = groupOf(graph)
    return selectedNodes.filter((node) => grouped.has(node))
  }, [graph, selectedNodes])

  const onShownChange = useCallback<OnNodesChange<Node>>(
    (changes) => {
      const positions = new Map(nodes.map((node) => [node.id, node.position]))
      const routed = routeFrameChanges(changes.toArray(), frames, graph.groups, positions)
      if (routed.nodes.length > 0) onNodesChange(new NodeChangeset(routed.nodes))
      if (routed.selected.size > 0) {
        setSelectedGroups((current) => {
          const next = new Set(current)
          for (const [group, selected] of routed.selected) {
            if (selected) next.add(group)
            else next.delete(group)
          }
          return next
        })
      }
    },
    [nodes, frames, graph.groups, onNodesChange],
  )

  const onEdgesChange = useCallback<OnEdgesChange<WireEdgeType>>(
    (changes) => {
      const selection = changes.getByType('select')
      if (selection.length > 0) {
        setSelectedWires((current) => {
          const next = new Set(current)
          for (const change of selection) {
            if (change.selected) next.add(change.id)
            else next.delete(change.id)
          }
          return next
        })
      }
    },
    [],
  )

  // Deleting is a change to the spec, which then comes back as a new graph.
  // Answering "no" keeps React Flow from removing anything on its own.
  const onBeforeDelete = useCallback<OnBeforeDelete<Node, WireEdgeType>>(
    ({ nodes: doomed, edges: cut }) => {
      const inputs = cut.flatMap((edge) => (edge.data?.wire.kind === 'confirmed' ? [edge.data.wire.to] : []))
      // Deleting a frame dissolves the group; its nodes stay unless they are selected too.
      const groups = doomed.flatMap((node) => frameGroup(node.id) ?? [])
      if (!readOnly && doomed.length + inputs.length > 0) {
        remove({ nodes: doomed.filter((node) => !isFrame(node)).map((node) => node.id), inputs, groups })
      }
      return Promise.resolve(false)
    },
    [readOnly, remove],
  )

  /** A wire may join an output and an input of the same type on two different nodes. */
  const isValidConnection = useCallback(
    (c: WireEdgeType | Connection) => {
      const from = handlePort(c.sourceHandle)
      const to = handlePort(c.targetHandle)
      if (c.source === c.target || from === null || to === null) return false
      const output = findPort(graph, { node: c.source, port: from }, 'produces')
      const input = findPort(graph, { node: c.target, port: to }, 'requires')
      return output !== undefined && input !== undefined && output.type === input.type
    },
    [graph],
  )

  const onEdgeClick = useCallback(
    (_event: unknown, edge: WireEdgeType) => {
      const wire = edge.data?.wire
      if (wire?.kind === 'suggestion' && !readOnly) connect(wire)
    },
    [connect, readOnly],
  )

  const onConnect = useCallback(
    (c: Connection) => {
      const from = handlePort(c.sourceHandle)
      const to = handlePort(c.targetHandle)
      if (from !== null && to !== null) {
        connect({ from: { node: c.source, port: from }, to: { node: c.target, port: to } })
      }
    },
    [connect],
  )

  // --- layout -----------------------------------------------------------------
  // Without saved positions the whole graph is laid out automatically, again
  // whenever nodes or ports change. Once positions are saved, only nodes that
  // are new get placed; everything else stays where the user put it.

  const measured = useNodesInitialized()
  const signature = useMemo(() => layoutSignature(graph), [graph])
  const pinned = graph.positions.size > 0
  const [layoutRequest, setLayoutRequest] = useState(0)
  /** Ports signature the current automatic layout was computed for. */
  const autoSignature = useRef<string | null>(null)
  /** The next layout runs without the typing delay: first load, or the button. */
  const eager = useRef(true)
  const layoutRun = useRef(0)

  useEffect(() => {
    if (!measured || graph.nodes.size === 0) return
    if (pinned) autoSignature.current = null

    const timer = window.setTimeout(
      () => {
        eager.current = false
        const current = flow.getNodes().filter((node) => !isFrame(node))
        const unplaced = current.filter((node) => node.className === UNPLACED).map((node) => node.id)
        const full = !pinned && autoSignature.current !== signature
        if (!full && unplaced.length === 0) return

        const run = ++layoutRun.current
        const sizes = measureNodes(flow, graph)
        const place = (targets: Map<string, XY>) =>
          setNodes((list) =>
            list.map((node) => {
              const position = targets.get(node.id)
              return position ? { ...node, position, className: undefined } : node
            }),
          )
        const wires = toLayoutEdges(graph, sizes)
        layoutGraph(sizes, wires, graph.groups).then(
          (computed) => {
            if (run !== layoutRun.current) return
            if (full) autoSignature.current = signature
            place(
              full
                ? tidyLayout(sizes, wires, computed, graph.groups)
                : placeNewNodes(computed, new Set(unplaced), current, sizes, wires, graph.groups),
            )
            if (full) {
              window.requestAnimationFrame(fitDiagram)
            }
          },
          (error: unknown) => {
            // Never leave nodes invisible: put the unplaced ones somewhere sensible.
            console.error('Automatic layout failed', error)
            if (run === layoutRun.current) {
              place(placeNewNodes(new Map(), new Set(unplaced), current, sizes, wires, graph.groups))
            }
          },
        )
      },
      eager.current ? 0 : LAYOUT_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [measured, signature, pinned, layoutRequest, graph, flow, setNodes, fitDiagram])

  const relayout = useCallback(() => {
    eager.current = true
    autoSignature.current = null
    if (pinned) onClearLayout()
    setLayoutRequest((count) => count + 1)
  }, [pinned, onClearLayout])

  // --- saving positions ---------------------------------------------------------
  // Dragging any node, or the frame of a group, saves the position of every
  // node, so the diagram stays exactly as it looks from then on.

  const dragStart = useRef(new Map<string, XY>())
  const rememberStart = useCallback((dragged: Node[]) => {
    dragStart.current = new Map(dragged.map((node) => [node.id, node.position]))
  }, [])
  const savePositions = useCallback(
    (dragged: Node[], held?: Node) => {
      if (readOnly) return
      const moved = dragged.some((node) => {
        const start = dragStart.current.get(node.id)
        return !start || start.x !== node.position.x || start.y !== node.position.y
      })
      if (!moved) return
      const all = flow.getNodes()
      const positions = positionsAfterDrag(all, dragged, graph.groups)
      // Nodes that are in no group join the one they are dropped on. One change to the spec, like any drag.
      const group = dropTarget(all, dragged, held, positions, graph)
      if (group === null) onSavePositions(positions)
      else joinGroup(group, dragged.map((node) => node.id), positions)
    },
    [flow, readOnly, graph, onSavePositions, joinGroup],
  )

  return (
    <HighlightContext.Provider value={highlight}>
      <ReactFlow
        className="canvas"
        forceColorMode="dark"
        nodes={shown}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onShownChange}
        onEdgesChange={onEdgesChange}
        onEdgeClick={onEdgeClick}
        onConnect={onConnect}
        onBeforeDelete={onBeforeDelete}
        onNodeDragStart={(_event, _node, dragged) => rememberStart(dragged)}
        onNodeDragStop={(_event, node, dragged) => savePositions(dragged, node)}
        onSelectionDragStart={(_event, dragged) => rememberStart(dragged)}
        onSelectionDragStop={(_event, dragged) => savePositions(dragged)}
        isValidConnection={isValidConnection}
        connectionLineComponent={DragWire}
        connectionRadius={28}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        deleteKeyCode={['Backspace', 'Delete']}
        nodesConnectable={!readOnly}
        nodesDraggable={!readOnly}
        nodesFocusable={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} />
        <Controls showInteractive={false} showFitView={false}>
          <ControlButton
            className="react-flow__controls-fitview"
            title="Fit the diagram in view"
            aria-label="Fit the diagram in view"
            onClick={fitDiagram}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          </ControlButton>
        </Controls>
        <MiniMap
          pannable
          zoomable
          nodeBorderRadius={4}
          nodeClassName={(node) => (node.type === 'frame' ? 'minimap-frame' : '')}
        />

        {showLegend && graph.types.size > 0 && (
          <Panel ref={legend} position="top-left" className="legend">
            <h2 className="legend__title">Types</h2>
            <ul className="legend__list" onMouseLeave={() => setFocusType(null)}>
              {[...graph.types].map(([name, def]) => (
                <li
                  key={name}
                  className={`legend__item${focusType === name ? ' is-active' : ''}`}
                  onMouseEnter={() => setFocusType(name)}
                >
                  <span className="legend__dot" style={{ background: def.color }} />
                  {name}
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <Panel position="top-right" className="actions">
          {!readOnly && selectedNodes.length > 0 && (
            <button
              type="button"
              className="btn"
              title="Put the selected nodes in a new group"
              onClick={() => groupNodes(selectedNodes)}
            >
              Group
            </button>
          )}
          {!readOnly && selectedMembers.length > 0 && (
            <button
              type="button"
              className="btn"
              title="Take the selected nodes out of their group"
              onClick={() => leaveGroup(selectedMembers)}
            >
              Remove from group
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={readOnly || graph.nodes.size === 0}
            title={pinned ? 'Discard the saved positions and arrange the nodes automatically' : 'Arrange the nodes again'}
            onClick={relayout}
          >
            Auto-layout
          </button>
        </Panel>

        {readOnly && (
          <Panel position="top-center" className="banner">
            The spec has errors. Showing the last valid version, read-only, until they are fixed.
          </Panel>
        )}

        {graph.nodes.size === 0 ? (
          <Panel position="center-left" className="empty">
            No nodes yet. Add some under <code>nodes:</code> in the text panel.
          </Panel>
        ) : (
          <Panel position="bottom-center" className="hint">
            <span>
              <i className="hint__dash" /> click a dashed wire to confirm it
            </span>
            <span>drag from port to port to connect</span>
            <span>double-click a name to rename</span>
            {graph.groups.size > 0 && <span>drop a node on a group to add it</span>}
            <span>
              select a node or wire, then <kbd>Del</kbd> to remove
            </span>
          </Panel>
        )}
      </ReactFlow>
    </HighlightContext.Provider>
  )
}

/**
 * Padding that shows the whole diagram. When that would put a node under the
 * legend, the diagram goes next to the legend or below it instead, whichever
 * leaves it larger.
 */
function fitPadding(flow: ReactFlowInstance, legend: HTMLElement | null): Parameters<typeof getViewportForBounds>[5] {
  const canvas = legend?.closest('.react-flow')
  const nodes = flow.getNodes()
  if (!legend || !canvas || nodes.length === 0) return FIT_PADDING

  const frame = canvas.getBoundingClientRect()
  const box = legend.getBoundingClientRect()
  // The legend sits in the top-left corner; this is the corner of it that nodes must stay clear of.
  const right = Math.ceil(box.right - frame.left + LEGEND_GAP)
  const bottom = Math.ceil(box.bottom - frame.top + LEGEND_GAP)
  const bounds = flow.getNodesBounds(nodes)
  const viewWith = (padding: typeof FIT_PADDING | Record<keyof typeof FIT_PADDING, `${number}px`>) =>
    getViewportForBounds(bounds, frame.width, frame.height, MIN_ZOOM, MAX_ZOOM, padding)

  const plain = viewWith(FIT_PADDING)
  const covered = nodes.some(
    (node) => node.position.x * plain.zoom + plain.x < right && node.position.y * plain.zoom + plain.y < bottom,
  )
  if (!covered) return FIT_PADDING

  const beside = { ...FIT_PADDING, left: `${right}px` } as const
  const below = { ...FIT_PADDING, top: `${bottom}px` } as const
  return viewWith(beside).zoom >= viewWith(below).zoom ? beside : below
}

/**
 * Canvas nodes for a graph: existing ones keep their state, saved positions
 * win, new ones wait for the layout. A node that was only renamed since
 * `previous` stays where it is, selected if it was.
 */
function reconcile(current: Node[], graph: Graph, previous: Graph | null): Node[] {
  const existing = new Map(current.map((node) => [node.id, node]))
  const renamed = renamedNode(previous, graph)
  return [...graph.nodes.keys()].map((id): Node => {
    const old = renamed?.to === id ? existing.get(renamed.from) : undefined
    // Its size is measured again: the title has changed.
    const node = old ? { ...old, id, measured: undefined } : existing.get(id)
    const saved = graph.positions.get(id)
    if (!node) {
      return {
        id,
        type: 'port',
        position: saved ?? { x: 0, y: 0 },
        data: {},
        className: saved ? undefined : UNPLACED,
      }
    }
    const inPlace =
      !saved ||
      (node.position.x === saved.x && node.position.y === saved.y && node.className !== UNPLACED)
    return inPlace ? node : { ...node, position: saved, className: undefined }
  })
}

/** The groups that are still selected in a new graph. A group that was only renamed stays selected. */
function keptGroups(selected: ReadonlySet<string>, graph: Graph, previous: Graph | null): ReadonlySet<string> {
  if (selected.size === 0) return selected
  const gone = [...(previous?.groups.keys() ?? [])].filter((group) => !graph.groups.has(group))
  const added = [...graph.groups.keys()].filter((group) => !previous?.groups.has(group))
  const [from] = gone
  const [to] = added
  const renamed =
    gone.length === 1 &&
    added.length === 1 &&
    from !== undefined &&
    to !== undefined &&
    JSON.stringify(previous?.groups.get(from)) === JSON.stringify(graph.groups.get(to))
  const kept = new Set<string>()
  for (const group of selected) {
    if (graph.groups.has(group)) kept.add(group)
    else if (renamed && group === from) kept.add(to)
  }
  return kept
}

/**
 * Where every node is once a drag has ended. The canvas reports the dragged
 * ones; of a dragged frame, the nodes are where it took them.
 */
function positionsAfterDrag(all: Node[], dragged: Node[], groups: Graph['groups']): Map<string, XY> {
  const positions = new Map<string, XY>()
  const boxes = new Map<string, Box>()
  for (const node of all) {
    if (isFrame(node) || node.className === UNPLACED) continue
    positions.set(node.id, node.position)
    const { width, height } = node.measured ?? {}
    if (width && height) boxes.set(node.id, { ...node.position, width, height })
  }
  const own = new Set(dragged.filter((node) => !isFrame(node)).map((node) => node.id))
  // The frames as they follow from the positions above, which may be one step behind the drag.
  const frames = frameBoxes(boxes, groups)
  for (const node of dragged) {
    const group = frameGroup(node.id)
    const frame = group === null ? undefined : frames.get(group)
    if (group === null) {
      positions.set(node.id, node.position)
    } else if (frame) {
      for (const member of groups.get(group) ?? []) {
        const at = positions.get(member)
        if (at && !own.has(member)) {
          positions.set(member, { x: at.x + node.position.x - frame.x, y: at.y + node.position.y - frame.y })
        }
      }
    }
  }
  return positions
}

/**
 * The group that nodes dragged to `positions` are to join: the one whose frame
 * holds the centre of the node the pointer held, or of the dragged nodes
 * together when they were moved as a selection. Only nodes that are in no
 * group join one by being dropped; null when there is nothing to join.
 */
function dropTarget(
  all: Node[],
  dragged: Node[],
  held: Node | undefined,
  positions: ReadonlyMap<string, XY>,
  graph: Graph,
): string | null {
  const grouped = groupOf(graph)
  if (dragged.length === 0 || dragged.some((node) => isFrame(node) || grouped.has(node.id))) return null

  const boxes = new Map<string, Box>()
  for (const node of all) {
    const at = positions.get(node.id)
    const { width, height } = node.measured ?? {}
    if (at && width && height) boxes.set(node.id, { ...at, width, height })
  }
  const dropped = (held ? [held] : dragged).flatMap((node) => boxes.get(node.id) ?? [])
  if (dropped.length === 0) return null
  const left = Math.min(...dropped.map((box) => box.x))
  const top = Math.min(...dropped.map((box) => box.y))
  const right = Math.max(...dropped.map((box) => box.x + box.width))
  const bottom = Math.max(...dropped.map((box) => box.y + box.height))
  return frameAt({ x: (left + right) / 2, y: (top + bottom) / 2 }, frameBoxes(boxes, graph.groups))
}

/** The one node that has another name than in `previous` and is otherwise the same, if that is all that changed among the nodes. */
function renamedNode(previous: Graph | null, graph: Graph): { from: string; to: string } | null {
  if (!previous || previous.nodes.size !== graph.nodes.size) return null
  const gone = [...previous.nodes.keys()].filter((id) => !graph.nodes.has(id))
  const added = [...graph.nodes.keys()].filter((id) => !previous.nodes.has(id))
  const [from] = gone
  const [to] = added
  if (gone.length !== 1 || added.length !== 1 || from === undefined || to === undefined) return null
  const same = JSON.stringify(previous.nodes.get(from)) === JSON.stringify(graph.nodes.get(to))
  return same ? { from, to } : null
}

/** Node sizes and port positions as rendered, so the layout matches what is on screen. */
function measureNodes(flow: ReactFlowInstance, graph: Graph): LayoutNode[] {
  return [...graph.nodes.keys()].map((id) => {
    const internal = flow.getInternalNode(id)
    const bounds = internal?.internals.handleBounds
    const width = internal?.measured.width ?? 200
    const ports: LayoutPort[] = []
    for (const handle of bounds?.target ?? []) {
      if (handle.id) ports.push({ id: portId(id, handle.id), side: 'WEST', x: 0, y: handle.y + handle.height / 2 })
    }
    for (const handle of bounds?.source ?? []) {
      if (handle.id) ports.push({ id: portId(id, handle.id), side: 'EAST', x: width, y: handle.y + handle.height / 2 })
    }
    return { id, width, height: internal?.measured.height ?? 80, ports }
  })
}

const portId = (node: string, handle: string) => `${node}\n${handle}`

/** Layout edges between ports. A wire whose port has not been measured yet is left out. */
function toLayoutEdges(graph: Graph, sizes: LayoutNode[]): LayoutEdge[] {
  const known = new Set(sizes.flatMap((node) => node.ports.map((port) => port.id)))
  return possibleWires(graph)
    .map((wire, index) => ({
      id: `e${index}`,
      fromPort: portId(wire.from.node, outHandle(wire.from.port)),
      toPort: portId(wire.to.node, inHandle(wire.to.port)),
    }))
    .filter((edge) => known.has(edge.fromPort) && known.has(edge.toPort))
}

/**
 * Positions for nodes that are new in a diagram whose other nodes are already
 * placed: where the automatic layout would put them, shifted into the frame of
 * the existing nodes, moved down until they overlap nothing, then off the wires.
 * A new node of a group goes by the nodes of that group that are placed, so
 * that it lands with them.
 */
function placeNewNodes(
  computed: Map<string, XY>,
  unplaced: Set<string>,
  current: Node[],
  sizes: LayoutNode[],
  wires: LayoutEdge[],
  groups: Graph['groups'],
): Map<string, XY> {
  const GAP = 24
  const size = new Map(sizes.map((node) => [node.id, node]))
  const placed = current.filter((node) => !unplaced.has(node.id))

  // Offset between the computed layout and where the given placed nodes actually are.
  const offsetTo = (anchors: Node[]) => {
    if (anchors.length === 0) return { dx: 0, dy: 0 }
    const min = (values: number[]) => Math.min(...values)
    return {
      dx: min(anchors.map((n) => n.position.x)) - min(anchors.map((n) => computed.get(n.id)?.x ?? 0)),
      dy: min(anchors.map((n) => n.position.y)) - min(anchors.map((n) => computed.get(n.id)?.y ?? 0)),
    }
  }
  const overall = offsetTo(placed)
  const groupOf = new Map<string, readonly string[]>()
  for (const members of groups.values()) for (const member of members) groupOf.set(member, members)
  const offsetFor = (id: string) => {
    const members = groupOf.get(id)
    const anchors = members ? placed.filter((node) => members.includes(node.id)) : []
    return anchors.length > 0 ? offsetTo(anchors) : overall
  }

  const occupied = placed.map((node) => ({
    x: node.position.x,
    y: node.position.y,
    width: size.get(node.id)?.width ?? 200,
    height: size.get(node.id)?.height ?? 80,
  }))
  const targets = new Map<string, XY>()
  for (const id of unplaced) {
    const at = computed.get(id) ?? { x: 0, y: 0 }
    const { dx, dy } = offsetFor(id)
    const box = {
      x: Math.round(at.x + dx),
      y: Math.round(at.y + dy),
      width: size.get(id)?.width ?? 200,
      height: size.get(id)?.height ?? 80,
    }
    for (let guard = 0; guard < 200; guard++) {
      const hit = occupied.find(
        (other) =>
          box.x < other.x + other.width + GAP &&
          other.x < box.x + box.width + GAP &&
          box.y < other.y + other.height + GAP &&
          other.y < box.y + box.height + GAP,
      )
      if (!hit) break
      box.y = hit.y + hit.height + GAP
    }
    occupied.push(box)
    targets.set(id, { x: box.x, y: box.y })
  }

  // Only the new nodes move: the others stay where the user put them.
  const all = new Map<string, XY>([...placed.map((node) => [node.id, node.position] as const), ...targets])
  const cleared = clearWires(sizes, wires, all, unplaced)
  for (const id of unplaced) targets.set(id, cleared.get(id) ?? targets.get(id) ?? { x: 0, y: 0 })
  return targets
}
