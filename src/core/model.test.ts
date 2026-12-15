import { describe, expect, it } from 'vitest'
import { deriveWires, highlightFor, inputKey, layoutSignature, refText, wiredInputs } from './model'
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
const graph = parseSpec(SPEC).graph!
const wires = deriveWires(graph)

describe('wiredInputs', () => {
  it('lists the inputs wired to the node and the inputs it feeds, not the open ones', () => {
    expect(wiredInputs(graph, 'fusion').map(refText)).toEqual(['fusion.img', 'logger.pose'])
    expect(wiredInputs(graph, 'cam').map(refText)).toEqual(['fusion.img'])
    expect(wiredInputs(graph, 'logger').map(refText)).toEqual(['logger.pose'])
  })

  it('is empty for a node without wires', () => {
    expect(wiredInputs(graph, 'gps')).toEqual([])
    expect(wiredInputs(graph, 'nobody')).toEqual([])
  })
})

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

describe('layoutSignature', () => {
  it('changes with the groups', () => {
    const grouped = parseSpec(`${SPEC}groups:\n  g: [cam]\n`).graph!
    expect(layoutSignature(grouped)).not.toBe(layoutSignature(graph))
    const other = parseSpec(`${SPEC}groups:\n  g: [cam, odo]\n`).graph!
    expect(layoutSignature(other)).not.toBe(layoutSignature(grouped))
  })

  it('stays the same when a group is only renamed', () => {
    const grouped = parseSpec(`${SPEC}groups:\n  g: [cam]\n`).graph!
    const renamed = parseSpec(`${SPEC}groups:\n  h: [cam]\n`).graph!
    expect(layoutSignature(renamed)).toBe(layoutSignature(grouped))
  })
})
