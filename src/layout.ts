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
