// The frame the canvas draws around the nodes of a group. A frame has no
// place or size of its own: it is always the box around its nodes.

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
