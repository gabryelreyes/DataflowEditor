import type { ReactFlowInstance } from '@xyflow/react'
import { FALLBACK_COLOR } from '../core/colors'
import { deriveWires, findPort, type Graph } from '../core/model'
import { handlePort, inHandle, outHandle, UNPLACED } from '../handles'
import type { Box, Scene, SceneFrame, SceneNode, ScenePort, SceneText, XY } from './svg'

/**
 * Reads the diagram off the canvas: every node with the size, text positions
 * and port positions it has on screen, and the frame of every group, so the
 * picture matches what the user sees. Relies on the markup of PortNode and
 * GroupFrame; keep the class names in step.
 */
export function captureScene(
  canvas: HTMLElement,
  flow: ReactFlowInstance,
  graph: Graph,
  title: string,
): Scene {
  const zoom = flow.getZoom()
  const elements = new Map<string, HTMLElement>()
  for (const element of canvas.querySelectorAll<HTMLElement>('.react-flow__node')) {
    if (element.dataset.id !== undefined) elements.set(element.dataset.id, element)
  }

  const nodes: SceneNode[] = []
  const frames: SceneFrame[] = []
  /** Where wires attach, by node and handle id. */
  const anchors = new Map<string, XY>()

  for (const node of flow.getNodes()) {
    const element = elements.get(node.id)
    const origin = flow.getInternalNode(node.id)?.internals.positionAbsolute
    // A node the layout has not placed yet is not on the canvas either.
    if (!element || !origin || node.className === UNPLACED) continue

    const frame = element.getBoundingClientRect()
    const boxOf = (target: Element): Box => {
      const rect = target.getBoundingClientRect()
      return {
        x: origin.x + (rect.left - frame.left) / zoom,
        y: origin.y + (rect.top - frame.top) / zoom,
        width: rect.width / zoom,
        height: rect.height / zoom,
      }
    }
    const textOf = (target: Element | null): SceneText | undefined =>
      target ? { ...boxOf(target), text: target.textContent ?? '' } : undefined

    // The frame of a group. Its own element has no size; the frame is drawn inside it.
    const group = element.querySelector('.gframe')
    if (group) {
      const bar = group.querySelector('.gframe__title')
      const label = textOf(group.querySelector('.gframe__name'))
      if (bar && label) {
        const barBox = boxOf(bar)
        frames.push({ box: boxOf(group), titleBottom: barBox.y + barBox.height, name: label })
      }
      continue
    }

    const box = boxOf(element)
    const titleBar = element.querySelector('.pnode__title')
    const name = textOf(element.querySelector('.pnode__name'))
    if (!titleBar || !name) continue
    const titleBox = boxOf(titleBar)

    const ports: ScenePort[] = []
    for (const item of element.querySelectorAll('.port')) {
      const label = textOf(item.querySelector('.port__label'))
      const handle = item.querySelector<HTMLElement>('.react-flow__handle')
      if (!label || !handle) continue
      const side = item.classList.contains('port--in') ? 'in' : 'out'
      // The colour belongs to the type, which the row only shows when it differs from the name.
      const port = handlePort(handle.dataset.handleid) ?? ''
      const type = findPort(graph, { node: node.id, port }, side === 'in' ? 'requires' : 'produces')?.type
      const dot = boxOf(handle)
      const centre = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 }
      // Wires end on the outer edge of the dot.
      anchors.set(
        anchorKey(node.id, handle.dataset.handleid ?? ''),
        { x: side === 'in' ? dot.x : dot.x + dot.width, y: centre.y },
      )
      ports.push({
        side,
        state: item.classList.contains('port--open')
          ? 'open'
          : item.classList.contains('port--orphan')
            ? 'orphan'
            : 'connected',
        color: (type !== undefined && graph.types.get(type)?.color) || FALLBACK_COLOR,
        dot: centre,
        label,
        type: textOf(item.querySelector('.port__type')),
        tag: textOf(item.querySelector('.port__tag')),
      })
    }

    nodes.push({
      box,
      titleBottom: titleBox.y + titleBox.height,
      name,
      badge: textOf(element.querySelector('.pnode__badge')),
      ports,
    })
  }

  const wires: Scene['wires'] = []
  for (const wire of deriveWires(graph)) {
    const from = anchors.get(anchorKey(wire.from.node, outHandle(wire.from.port)))
    const to = anchors.get(anchorKey(wire.to.node, inHandle(wire.to.port)))
    if (!from || !to) continue
    wires.push({ from, to, kind: wire.kind, color: graph.types.get(wire.type)?.color ?? FALLBACK_COLOR })
  }

  return { title, nodes, wires, frames }
}

const anchorKey = (node: string, handle: string) => `${node}\n${handle}`
