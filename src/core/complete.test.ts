import { describe, expect, it } from 'vitest'
import { completeAt } from './complete'
import { parseSpec } from './parse'

const BASE = `types:
  image: { color: "#4fc3f7" }
nodes:
  camera: { produces: { left: image, right: image } }
  odometry: { produces: { pose: pose } }
  gps: { produces: { pose: pose } }
  fusion:
    requires: { pose_odom: pose, pose_gps: pose, left_img: image, map: }
    produces: { pose: pose }
wires:
  fusion.pose_odom: odometry.pose
`
const graph = parseSpec(BASE).graph!
const TYPES = ['image', 'pose', 'map']

/** BASE with more lines at the end of the `nodes` section. */
const withNode = (lines: string) => BASE.replace('wires:', `${lines}\nwires:`)

/** Completions at the `|` marker in `text`, as labels. */
function at(text: string) {
  const offset = text.indexOf('|')
  const clean = text.replace('|', '')
  const result = completeAt(clean, offset, graph)
  return result && {
    labels: result.options.map((o) => o.label),
    word: clean.slice(result.from, offset),
    eager: result.eager,
    options: result.options,
  }
}

describe('completeAt', () => {
  it('offers the inputs without a wire as keys under wires, then chains to the output', () => {
    const result = at(`${BASE}  |`)
    expect(result?.labels).toEqual(['fusion.pose_gps', 'fusion.left_img', 'fusion.map'])
    expect(result?.options[0]).toMatchObject({ insert: 'fusion.pose_gps: ', chain: true, detail: 'pose' })
    expect(result?.eager).toBe(false)
  })

  it('offers the outputs of the input’s type after the key, several per node', () => {
    const result = at(`${BASE}  fusion.pose_gps: |`)
    expect(result?.labels).toEqual(['odometry.pose', 'gps.pose']) // never fusion.pose itself
    expect(result?.eager).toBe(true)
    expect(result?.options[0]).toMatchObject({ insert: 'odometry.pose', detail: 'pose' })
    expect(at(`${BASE}  fusion.left_img: |`)?.labels).toEqual(['camera.left', 'camera.right'])
  })

  it('does not offer an input that already has a line under wires', () => {
    // Picking it again would write a duplicate key, which stops the whole spec from being read.
    expect(at(`${BASE}  fusion.pose_gps:\n  |`)?.labels).toEqual(['fusion.left_img', 'fusion.map'])
    expect(at(`${BASE}  fusion.pose_gps: odometry.nope\n  "fusion.map":\n  |`)?.labels).toEqual(['fusion.left_img'])
  })

  it('narrows to the word being typed', () => {
    const result = at(`${BASE}  fusion.pose_gps: g|`)
    expect(result?.word).toBe('g')
    expect(result?.labels).toEqual(['odometry.pose', 'gps.pose']) // the editor filters by the word
  })

  it('offers outputs inside a one-line wires section', () => {
    const inline = BASE.replace(/wires:[^]*$/, 'wires: { fusion.pose_gps: |')
    expect(at(inline)?.labels).toEqual(['odometry.pose', 'gps.pose'])
  })

  it('offers type names after a port name', () => {
    const block = at(withNode('  viewer:\n    requires:\n      front: |'))
    expect(block?.labels).toEqual(TYPES)
    expect(block?.eager).toBe(true)
    expect(at(withNode('  viewer: { produces: { out: po| } }'))?.labels).toEqual(TYPES)
    expect(at(withNode('  viewer:\n    produces:\n      out: |'))?.labels).toEqual(TYPES)
  })

  it('offers requires and produces inside a node', () => {
    const block = at(withNode('  viewer:\n    |'))
    expect(block?.labels).toEqual(['requires', 'produces'])
    expect(block?.options.map((o) => o.insert)).toEqual(['requires:\n\t${}', 'produces:\n\t${}'])
    const inline = at(withNode('  viewer: { re|'))
    expect(inline?.options.map((o) => o.insert)).toEqual(['requires: { ${} }', 'produces: { ${} }'])
  })

  it('offers the sections that are missing at the top level', () => {
    expect(at('|')?.labels).toEqual(['nodes', 'types', 'wires', 'groups'])
    expect(at('|')?.options[2]?.insert).toBe('wires:\n\t${}')
    expect(at(`${BASE}|`)?.labels).toEqual(['groups'])
    expect(at(`${BASE}groups:\n|`)).toBeNull()
    expect(at('nodes:\n  a:\nwi|')?.labels).toEqual(['types', 'wires', 'groups'])
  })

  it('offers undeclared types and `color` in the types section', () => {
    expect(at(BASE.replace('nodes:', '  |\nnodes:'))?.labels).toEqual(['pose', 'map'])
    expect(at(BASE.replace('{ color: "#4fc3f7" }', '{ |'))?.labels).toEqual(['color'])
  })

  it('stays quiet where there is nothing useful to offer', () => {
    expect(at(withNode('  new_no|'))).toBeNull() // a new node name
    expect(at(withNode('  viewer:\n    requires:\n      |'))).toBeNull() // a new port name
    expect(at(withNode('  viewer: { requires: { fr|'))).toBeNull() // a new port name
    expect(at(withNode('  viewer: { produces: [|] }'))).toBeNull() // a list is not a way to write ports
    expect(at(withNode('  viewer:\n    requires:\n      - |'))).toBeNull()
    expect(at(`${BASE}  fusion.pose_gps: gps.pose # because |`)).toBeNull() // comment
    expect(at(BASE.replace('"#4fc3f7"', '"#4f|c3f7"'))).toBeNull() // colour value
    expect(at(`${BASE}  fusion.map: |`)).toBeNull() // nothing produces the type
    expect(at(`${BASE}  nowhere.x: |`)).toBeNull() // not an input
    expect(at(`${BASE}layout:\n  cam|`)).toBeNull()
  })

  it('quotes names that need it', () => {
    const text = 'nodes:\n  "front camera": { produces: { t: t } }\n  "my view": { requires: { t: t } }\nwires:\n  '
    const quoted = parseSpec(text).graph!
    expect(completeAt(text, text.length, quoted)?.options[0]?.insert).toBe('"my view.t": ')
    const value = `${text}"my view.t": `
    expect(completeAt(value, value.length, quoted)?.options[0]?.insert).toBe('"front camera.t"')
  })

  describe('groups', () => {
    const grouped = `${BASE}groups:\n  vision: [camera]\n`
    const groupedGraph = parseSpec(grouped).graph!
    const offer = (text: string) =>
      completeAt(text.replace('|', ''), text.indexOf('|'), groupedGraph)?.options.map((o) => o.label)

    it('offers groups as a section, once', () => {
      expect(at('nodes:\n  a: {}\n|')?.labels).toContain('groups')
      expect(offer(`${grouped}|`) ?? []).not.toContain('groups')
    })

    it('offers the nodes that are in no group inside a group list', () => {
      expect(offer(`${grouped}  nav: [|`)).toEqual(['odometry', 'gps', 'fusion'])
      expect(offer(`${grouped}  nav: [gps, |`)).toEqual(['odometry', 'fusion'])
      expect(offer(`${grouped}  nav: [gps, |, "fusion"]`)).toEqual(['odometry'])
      expect(offer(`${grouped}  nav:\n    - |`)).toEqual(['odometry', 'gps', 'fusion'])
    })

    it('completes the word being typed, and quotes a name that needs it', () => {
      const result = completeAt(`${grouped}  nav: [od`, `${grouped}  nav: [od`.length, groupedGraph)
      expect(result && `${grouped}  nav: [od`.slice(result.from)).toBe('od')
      expect(result?.eager).toBe(true)

      const spaced = parseSpec('nodes:\n  "front camera": {}\n').graph!
      const text = 'nodes:\n  "front camera": {}\ngroups:\n  g: ['
      expect(completeAt(text, text.length, spaced)?.options[0]).toMatchObject({
        label: 'front camera',
        insert: '"front camera"',
      })
    })

    it('has nothing to offer for the name of a group', () => {
      expect(offer(`${grouped}  |`)).toBeUndefined()
    })
  })
})
