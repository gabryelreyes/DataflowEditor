import { describe, expect, it } from 'vitest'
import { completeAt } from './complete'
import { parseSpec } from './parse'

const BASE = `types:
  image: { color: "#4fc3f7" }
nodes:
  camera: { produces: [image] }
  webcam: { produces: [image] }
  settings: { produces: [config] }
  detector:
    requires:
      image: camera
    produces: [objects]
`
const graph = parseSpec(BASE).graph!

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
  it('offers the producers of a type after `type:` under requires', () => {
    const result = at(`${BASE}  viewer:\n    requires:\n      image: |`)
    expect(result?.labels).toEqual(['camera', 'webcam'])
    expect(result?.eager).toBe(true)
    expect(result?.options[0]?.detail).toBe('produces image')
  })

  it('narrows to the word being typed', () => {
    const result = at(`${BASE}  viewer:\n    requires:\n      image: web|`)
    expect(result?.word).toBe('web')
    expect(result?.labels).toEqual(['camera', 'webcam']) // the editor filters by the word
  })

  it('never offers a node as its own source', () => {
    const own = parseSpec('nodes:\n  a: { produces: [t] }\n  b: { requires: [t], produces: [t] }\n').graph!
    const text = 'nodes:\n  b:\n    requires:\n      t: '
    expect(completeAt(text, text.length, own)?.options.map((o) => o.label)).toEqual(['a'])
  })

  it('offers producers inside a one-line node', () => {
    expect(at(`${BASE}  viewer: { requires: { image: | } }`)?.labels).toEqual(['camera', 'webcam'])
    expect(at(`${BASE}  viewer: { requires: { config: s| }, produces: [x] }`)?.labels).toEqual(['settings'])
  })

  it('offers type names as keys under requires, then chains to the producer', () => {
    const result = at(`${BASE}  viewer:\n    requires:\n      |`)
    expect(result?.labels).toEqual(['image', 'config', 'objects'])
    expect(result?.options[0]).toMatchObject({ insert: 'image: ', chain: true })
    expect(result?.eager).toBe(false)
  })

  it('leaves out types the node already has', () => {
    expect(at(BASE.replace('image: camera\n', 'image: camera\n      |\n'))?.labels).toEqual(['config', 'objects'])
    expect(at(BASE.replace('produces: [objects]', 'produces: [objects, |]'))?.labels).toEqual(['image', 'config'])
  })

  it('offers type names in lists, one-line or one per line', () => {
    expect(at(`${BASE}  viewer: { produces: [|] }`)?.labels).toEqual(['image', 'config', 'objects'])
    expect(at(`${BASE}  viewer:\n    requires: [image, co|`)?.word).toBe('co')
    expect(at(`${BASE}  viewer:\n    requires:\n      - |`)?.labels).toEqual(['image', 'config', 'objects'])
    expect(at(`${BASE}  viewer:\n    requires:\n    - im|`)?.labels).toEqual(['image', 'config', 'objects'])
  })

  it('offers requires and produces inside a node', () => {
    const block = at(`${BASE}  viewer:\n    |`)
    expect(block?.labels).toEqual(['requires', 'produces'])
    expect(block?.options[0]?.insert).toBe('requires:\n\t${}')
    const inline = at(`${BASE}  viewer: { re|`)
    expect(inline?.options[0]?.insert).toBe('requires: { ${} }')
  })

  it('offers the sections that are missing at the top level', () => {
    expect(at('|')?.labels).toEqual(['nodes', 'types'])
    expect(at(`${BASE}|`)).toBeNull()
    expect(at('nodes:\n  a:\nty|')?.labels).toEqual(['types'])
  })

  it('offers undeclared types and `color` in the types section', () => {
    expect(at(BASE.replace('nodes:', '  |\nnodes:'))?.labels).toEqual(['config', 'objects'])
    expect(at(BASE.replace('{ color: "#4fc3f7" }', '{ |'))?.labels).toEqual(['color'])
  })

  it('stays quiet where there is nothing useful to offer', () => {
    expect(at(`${BASE}  new_no|`)).toBeNull() // a new node name
    expect(at(`${BASE}  viewer:\n    requires:\n      image: camera # because |`)).toBeNull() // comment
    expect(at(BASE.replace('"#4fc3f7"', '"#4f|c3f7"'))).toBeNull() // colour value
    expect(at(`${BASE}  viewer:\n    requires:\n      nothing: |`)).toBeNull() // no producer exists
    expect(at(`${BASE}layout:\n  cam|`)).toBeNull()
  })

  it('quotes names that need it', () => {
    const quoted = parseSpec('nodes:\n  "front camera": { produces: [t] }\n  v: { requires: [t] }\n').graph!
    const text = 'nodes:\n  v:\n    requires:\n      t: '
    expect(completeAt(text, text.length, quoted)?.options[0]?.insert).toBe('"front camera"')
  })
})
