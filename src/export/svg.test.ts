import { describe, expect, it } from 'vitest'
import { imageName } from './export'
import { renderSvg, type Scene, type SceneNode } from './svg'

/** A node as the canvas would measure it: 180 wide, one port row under the title. */
function node(name: string, x: number, y: number, port: 'in' | 'out', open = false): SceneNode {
  return {
    box: { x, y, width: 180, height: 70 },
    titleBottom: y + 31,
    name: { x: x + 12, y: y + 8, width: 60, height: 16, text: name },
    badge: open ? { x: x + 152, y: y + 8, width: 16, height: 16, text: '1' } : undefined,
    ports: [
      {
        side: port,
        state: open ? 'open' : 'connected',
        color: '#ba68c8',
        dot: { x: port === 'in' ? x : x + 180, y: y + 50 },
        label: { x: x + 14, y: y + 42, width: 30, height: 16, text: 'pose' },
        tag: open ? { x: x + 50, y: y + 43, width: 52, height: 14, text: 'confirm' } : undefined,
      },
    ],
  }
}

const scene = (overrides: Partial<Scene> = {}): Scene => ({
  title: 'robot',
  nodes: [node('odometry', 0, 0, 'out'), node('planner', 300, 40, 'in')],
  wires: [{ from: { x: 185.5, y: 50 }, to: { x: 294.5, y: 90 }, color: '#ba68c8', kind: 'confirmed' }],
  ...overrides,
})

describe('renderSvg', () => {
  it('sizes the image to the diagram plus a margin', () => {
    const { svg, width, height } = renderSvg(scene())
    // The nodes span 0..480 by 0..110 and the margin is 24.
    expect(width).toBe(528)
    expect(height).toBe(158)
    expect(svg).toContain('width="528" height="158" viewBox="-24 -24 528 158"')
  })

  it('counts a port dot on the outer edge as part of the diagram', () => {
    const { svg } = renderSvg(scene({ nodes: [node('planner', 0, 0, 'in')], wires: [] }))
    expect(svg).toContain('viewBox="-30 -24 234 118"')
  })

  it('draws a confirmed wire solid, over the nodes, with the curve of the canvas', () => {
    const { svg } = renderSvg(scene())
    const wire = '<path d="M185.5,50 C240,50 240,90 294.5,90" stroke="#ba68c8"/>'
    expect(svg).toContain(wire)
    expect(svg.indexOf(wire)).toBeGreaterThan(svg.lastIndexOf('<circle'))
  })

  it('draws a suggestion dashed, under the nodes', () => {
    const { svg } = renderSvg(
      scene({
        nodes: [node('odometry', 0, 0, 'out'), node('planner', 300, 40, 'in', true)],
        wires: [{ from: { x: 185.5, y: 50 }, to: { x: 294.5, y: 90 }, color: '#ba68c8', kind: 'suggestion' }],
      }),
    )
    const dashed = svg.indexOf('stroke-dasharray="5 7"')
    expect(dashed).toBeGreaterThan(-1)
    expect(dashed).toBeLessThan(svg.indexOf('<circle'))
    // The open input: a ring instead of a dot, its note in capitals, and the count on the node.
    expect(svg).toContain('fill="#252a34" stroke="#ba68c8"')
    expect(svg).toContain('>CONFIRM</text>')
    expect(svg).toContain('>1</text>')
  })

  it('draws the type of a named port after its name, dimmer', () => {
    const named = node('fusion', 0, 0, 'in')
    const port = named.ports[0]!
    port.label = { x: 14, y: 42, width: 62, height: 16, text: 'pose_odom' }
    port.type = { x: 83, y: 42, width: 28, height: 16, text: 'pose' }
    const { svg } = renderSvg(scene({ nodes: [named], wires: [] }))
    expect(svg).toMatch(/<text x="14"[^>]*fill="#c3c9d6"[^>]*>pose_odom<\/text>/)
    expect(svg).toMatch(/<text x="83"[^>]*fill="#8f97a8"[^>]*>pose<\/text>/)
  })

  it('draws one text for a port named after its type', () => {
    const { svg } = renderSvg(scene({ nodes: [node('odometry', 0, 0, 'out')], wires: [] }))
    expect(svg.match(/>pose<\/text>/g)).toHaveLength(1)
    expect(svg).not.toContain('#8f97a8')
  })

  it('pins text to the width it had on the canvas', () => {
    const { svg } = renderSvg(scene())
    expect(svg).toContain('textLength="60" lengthAdjust="spacingAndGlyphs" font-weight="600"')
  })

  it('makes room for a wire that runs backwards', () => {
    const forwards = renderSvg(scene())
    const backwards = renderSvg(
      scene({
        nodes: [node('odometry', 300, 0, 'out'), node('planner', 0, 40, 'in')],
        wires: [{ from: { x: 485.5, y: 50 }, to: { x: -5.5, y: 90 }, color: '#ba68c8', kind: 'confirmed' }],
      }),
    )
    expect(backwards.width).toBeGreaterThan(forwards.width)
  })

  it('escapes names and drops characters XML cannot carry', () => {
    const { svg } = renderSvg(
      scene({ title: 'a&b', nodes: [node('<img src="x">\u0001', 0, 0, 'out')], wires: [] }),
    )
    expect(svg).toContain('<title>a&amp;b</title>')
    expect(svg).toContain('&lt;img src=&quot;x&quot;&gt;</text>')
    expect(svg).not.toContain('<img')
    expect(svg).not.toContain('\u0001')
  })

  it('renders an empty scene as a small blank image', () => {
    const { width, height } = renderSvg({ title: '', nodes: [], wires: [] })
    expect([width, height]).toEqual([48, 48])
  })
})

describe('imageName', () => {
  it('swaps the spec extension for the image one', () => {
    expect(imageName('robot-navigation.yaml', 'svg')).toBe('robot-navigation.svg')
    expect(imageName('flow.YML', 'png')).toBe('flow.png')
    expect(imageName('notes.txt', 'png')).toBe('notes.txt.png')
    expect(imageName('.yaml', 'svg')).toBe('diagram.svg')
  })
})
