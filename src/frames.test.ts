import { describe, expect, it } from 'vitest'
import { frameBox } from './frames'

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
