import { describe, expect, it } from 'vitest'
import { frameAt, frameBox, frameBoxes, frameGroup, frameId, routeFrameChanges } from './frames'

describe('frameBox', () => {
  it('boxes its members with padding and room for the title', () => {
    expect(
      frameBox([
        { x: 100, y: 50, width: 80, height: 40 },
        { x: 300, y: 20, width: 60, height: 100 },
      ]),
    ).toEqual({ x: 84, y: -26, width: 292, height: 162 })
  })

  it('has no box without members', () => {
    expect(frameBox([])).toBeNull()
  })
})

describe('frameBoxes', () => {
  const boxes = new Map([
    ['a', { x: 0, y: 0, width: 100, height: 40 }],
    ['b', { x: 200, y: 0, width: 100, height: 40 }],
  ])

  it('frames each group around the nodes it has a box for', () => {
    const result = frameBoxes(boxes, new Map([['g', ['a', 'b', 'unplaced']], ['empty', []], ['h', ['unplaced']]]))
    expect([...result]).toEqual([['g', { x: -16, y: -46, width: 332, height: 102 }]])
  })
})

describe('frames as canvas nodes', () => {
  const frames = new Map([['g', { x: 0, y: 0, width: 300, height: 200 }]])
  const groups = new Map([['g', ['a', 'b']]])
  const positions = new Map([
    ['a', { x: 16, y: 46 }],
    ['b', { x: 150, y: 46 }],
    ['c', { x: 500, y: 0 }],
  ])

  it('names frames so that they cannot be taken for nodes', () => {
    expect(frameId('g')).toBe('group.g')
    expect(frameGroup('group.g')).toBe('g')
    expect(frameGroup('group.with.dots')).toBe('with.dots')
    expect(frameGroup('a')).toBeNull()
  })

  it('turns a move of a frame into moves of its members', () => {
    const { nodes } = routeFrameChanges(
      [{ id: 'group.g', type: 'position', position: { x: 10, y: -5 }, dragging: true }],
      frames,
      groups,
      positions,
    )
    expect(nodes).toEqual([
      { id: 'a', type: 'position', position: { x: 26, y: 41 }, dragging: true },
      { id: 'b', type: 'position', position: { x: 160, y: 41 }, dragging: true },
    ])
  })

  it('moves a member only once when it is dragged along with its frame', () => {
    const { nodes } = routeFrameChanges(
      [
        { id: 'a', type: 'position', position: { x: 26, y: 41 }, dragging: true },
        { id: 'group.g', type: 'position', position: { x: 10, y: -5 }, dragging: true },
      ],
      frames,
      groups,
      positions,
    )
    expect(nodes.filter((c) => c.type === 'position' && c.id === 'a')).toHaveLength(1)
    expect(nodes.find((c) => c.type === 'position' && c.id === 'b')).toMatchObject({ position: { x: 160, y: 41 } })
  })

  it('reports the selection of frames and drops their other changes', () => {
    const result = routeFrameChanges(
      [
        { id: 'group.g', type: 'select', selected: true },
        { id: 'group.g', type: 'dimensions', dimensions: { width: 1, height: 1 } },
        { id: 'c', type: 'select', selected: true },
      ],
      frames,
      groups,
      positions,
    )
    expect([...result.selected]).toEqual([['g', true]])
    expect(result.nodes).toEqual([{ id: 'c', type: 'select', selected: true }])
  })

  it('passes changes of nodes through untouched', () => {
    const changes = [{ id: 'c', type: 'position' as const, position: { x: 1, y: 2 }, dragging: false }]
    const result = routeFrameChanges(changes, frames, groups, positions)
    expect(result.nodes).toEqual(changes)
    expect(result.selected.size).toBe(0)
  })
})

describe('frameAt', () => {
  const frames = new Map([
    ['big', { x: 0, y: 0, width: 400, height: 400 }],
    ['small', { x: 100, y: 100, width: 50, height: 50 }],
  ])

  it('finds the frame under a point, the smallest one when frames overlap', () => {
    expect(frameAt({ x: 10, y: 10 }, frames)).toBe('big')
    expect(frameAt({ x: 120, y: 120 }, frames)).toBe('small')
    expect(frameAt({ x: 500, y: 10 }, frames)).toBeNull()
  })

  it('counts the edge of a frame as inside', () => {
    expect(frameAt({ x: 400, y: 400 }, frames)).toBe('big')
    expect(frameAt({ x: 400.5, y: 400 }, frames)).toBeNull()
  })
})
