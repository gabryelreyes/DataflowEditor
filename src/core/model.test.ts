import { describe, expect, it } from 'vitest'
import { deriveWires, highlightFor, inputKey } from './model'
import { parseSpec } from './parse'

const SPEC = `nodes:
  cam: { produces: { left: image, right: image } }
  odo: { produces: { pose: pose } }
  gps: { produces: { pose: pose } }
  fusion:
    requires: { img: image, pose: pose }
    produces: { pose: pose }
  logger: { requires: { pose: pose } }

wires:
  fusion.img: cam.left
  logger.pose: fusion.pose
`
const wires = deriveWires(parseSpec(SPEC).graph!)

describe('highlightFor', () => {
  it('is null while nothing is selected', () => {
    expect(highlightFor(wires, new Set())).toBeNull()
  })

  it('takes the wires of the selected node, both ways, and what they lead to', () => {
    const highlight = highlightFor(wires, new Set(['fusion']))!
    expect([...highlight.nodes].sort()).toEqual(['cam', 'fusion', 'gps', 'logger', 'odo'])
    expect([...highlight.wires].sort()).toEqual([
      'confirmed|cam.left|fusion.img',
      'confirmed|fusion.pose|logger.pose',
      // fusion.pose is open: its suggestions count as its wires.
      'suggestion|gps.pose|fusion.pose',
      'suggestion|odo.pose|fusion.pose',
    ])
    expect([...highlight.inputs].sort()).toEqual(
      [inputKey('fusion', 'img'), inputKey('fusion', 'pose'), inputKey('logger', 'pose')].sort(),
    )
    expect([...highlight.outputs].sort()).toEqual(
      [inputKey('cam', 'left'), inputKey('fusion', 'pose'), inputKey('gps', 'pose'), inputKey('odo', 'pose')].sort(),
    )
  })

  it('leaves out nodes and ports the selection has no wire to', () => {
    const highlight = highlightFor(wires, new Set(['cam']))!
    expect([...highlight.nodes].sort()).toEqual(['cam', 'fusion'])
    expect([...highlight.outputs]).toEqual([inputKey('cam', 'left')])
    expect([...highlight.inputs]).toEqual([inputKey('fusion', 'img')])
  })

  it('joins the wires of several selected nodes', () => {
    const highlight = highlightFor(wires, new Set(['cam', 'logger']))!
    expect([...highlight.wires].sort()).toEqual(['confirmed|cam.left|fusion.img', 'confirmed|fusion.pose|logger.pose'])
  })
})
