import type { NodeChange, XYPosition } from '@xyflow/react'

// The frame the canvas draws around the nodes of a group. A frame has no
// place or size of its own: it is always the box around its nodes. On the
// canvas it is a node all the same, so that it can be selected and dragged;
// what is done to it is passed on to its nodes.

/** Room between the nodes of a group and the edge of its frame. */
export const FRAME_PADDING = 16
/** Height of the title bar, which sits above that room. */
export const FRAME_TITLE = 30

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The frame around the given nodes. Null when there are none. */
export function frameBox(members: readonly Box[]): Box | null {
  if (members.length === 0) return null
  const left = Math.min(...members.map((box) => box.x))
  const top = Math.min(...members.map((box) => box.y))
  const right = Math.max(...members.map((box) => box.x + box.width))
  const bottom = Math.max(...members.map((box) => box.y + box.height))
  return {
    x: left - FRAME_PADDING,
    y: top - FRAME_PADDING - FRAME_TITLE,
    width: right - left + 2 * FRAME_PADDING,
    height: bottom - top + 2 * FRAME_PADDING + FRAME_TITLE,
  }
}

type Groups = ReadonlyMap<string, readonly string[]>

/** The frame of each group that has at least one node with a box. */
export function frameBoxes(boxes: ReadonlyMap<string, Box>, groups: Groups): Map<string, Box> {
  const result = new Map<string, Box>()
  for (const [group, members] of groups) {
    const frame = frameBox(members.flatMap((member) => boxes.get(member) ?? []))
    if (frame) result.set(group, frame)
  }
  return result
}

/** The group whose frame the point is in: the smallest such frame where frames overlap. Null when it is in none. */
export function frameAt(point: XYPosition, frames: ReadonlyMap<string, Box>): string | null {
  let found: string | null = null
  let area = Infinity
  for (const [group, box] of frames) {
    const inside =
      point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height
    if (inside && box.width * box.height < area) {
      found = group
      area = box.width * box.height
    }
  }
  return found
}

const FRAME_PREFIX = 'group.'

/** The id of the canvas node that is the frame of a group. A node name has no dot, so it is never one of those. */
export const frameId = (group: string) => `${FRAME_PREFIX}${group}`

/** The group whose frame has this id. Null for the id of a node. */
export const frameGroup = (id: string) => (id.startsWith(FRAME_PREFIX) ? id.slice(FRAME_PREFIX.length) : null)

/**
 * Sorts out the changes the canvas reports for its nodes, some of which are
 * frames. Changes of nodes pass through. A frame that moved moves its nodes
 * by as much instead, apart from those that are moving on their own account
 * in the same batch. Whether a frame is selected is reported by group. Nothing
 * else about a frame can change.
 */
export function routeFrameChanges<Change extends NodeChange>(
  changes: readonly Change[],
  frames: ReadonlyMap<string, Box>,
  groups: Groups,
  positions: ReadonlyMap<string, XYPosition>,
): { nodes: (Change | NodeChange)[]; selected: Map<string, boolean> } {
  const nodes: (Change | NodeChange)[] = []
  const selected = new Map<string, boolean>()
  const moving = new Set(
    changes.flatMap((change) => (change.type === 'position' && frameGroup(change.id) === null ? [change.id] : [])),
  )

  for (const change of changes) {
    const group = 'id' in change ? frameGroup(change.id) : null
    if (group === null) {
      nodes.push(change)
    } else if (change.type === 'select') {
      selected.set(group, change.selected)
    } else if (change.type === 'position' && change.position) {
      const frame = frames.get(group)
      if (!frame) continue
      const dx = change.position.x - frame.x
      const dy = change.position.y - frame.y
      for (const member of groups.get(group) ?? []) {
        const at = positions.get(member)
        if (!at || moving.has(member)) continue
        nodes.push({ id: member, type: 'position', position: { x: at.x + dx, y: at.y + dy }, dragging: change.dragging })
      }
    }
  }
  return { nodes, selected }
}
