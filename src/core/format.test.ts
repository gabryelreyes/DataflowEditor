import { describe, expect, it } from 'vitest'
import { SAMPLE_YAML, STARTER_YAML } from '../sample'
import { HELP_TOPICS } from '../syntax-help'
import { deleteSelection, setSource, writeLayout } from './edit'
import { formatSpec } from './format'
import { parseSpec } from './parse'

const MESSY = `# top comment

types:
  imu_data:     { color: "#4fc3f7" }
  gps_fix:      {color: "#81c784"}


nodes:
  imu:           { produces: { imu_data: imu_data } }
  gps: {produces: {gps_fix: gps_fix,other: other}}

  odometry:
      requires:
          wheel_ticks:   wheel_encoder
          imu_data:              # open
      produces: { pose: pose }
  lister:
    requires:
    - a   # first
    - b
`

const CLEAN = `# top comment

types:
  imu_data: { color: "#4fc3f7" }
  gps_fix: { color: "#81c784" }

nodes:
  imu: { produces: { imu_data: imu_data } }
  gps: { produces: { gps_fix: gps_fix, other: other } }

  odometry:
    requires:
      wheel_ticks: wheel_encoder
      imu_data: # open
    produces: { pose: pose }
  lister:
    requires:
      - a # first
      - b
`

describe('formatSpec', () => {
  it('normalises indentation and spacing, keeping comments, order and blank lines', () => {
    expect(formatSpec(MESSY)).toBe(CLEAN)
  })

  it('leaves formatted text unchanged', () => {
    expect(formatSpec(CLEAN)).toBe(CLEAN)
  })

  it('does not change what the spec means', () => {
    const before = parseSpec(MESSY)
    const after = parseSpec(formatSpec(MESSY)!)
    expect([...after.graph!.nodes]).toEqual([...before.graph!.nodes])
    expect([...after.graph!.sources]).toEqual([...before.graph!.sources])
    expect(after.diagnostics.map((d) => d.message)).toEqual(before.diagnostics.map((d) => d.message))
  })

  it('refuses text with syntax errors', () => {
    expect(formatSpec('nodes:\n  a: ]\n')).toBeNull()
  })

  it('handles an empty or comment-only document', () => {
    expect(formatSpec('')).toBe('')
    expect(formatSpec('# nothing yet\n')).toBe('# nothing yet\n')
  })

  it('handles nested and empty one-line collections', () => {
    const text = 'nodes:\n  a: {requires: {t: b}, produces: []}\n  b: {produces: [ t ]}\n'
    expect(formatSpec(text)).toBe('nodes:\n  a: { requires: { t: b }, produces: [] }\n  b: { produces: [t] }\n')
  })

  it('the built-in documents and the help examples are already formatted', () => {
    expect(formatSpec(SAMPLE_YAML)).toBe(SAMPLE_YAML)
    expect(formatSpec(STARTER_YAML)).toBe(STARTER_YAML)
    for (const topic of HELP_TOPICS) {
      if (topic.example) expect(formatSpec(`${topic.example}\n`)).toBe(`${topic.example}\n`)
    }
  })

  it('what the canvas writes is already formatted', () => {
    const wired = setSource(CLEAN, {
      from: { node: 'imu', port: 'imu_data' },
      to: { node: 'odometry', port: 'imu_data' },
    })!
    expect(wired).toContain('\nwires:\n  odometry.imu_data: imu.imu_data\n')
    expect(formatSpec(wired)).toBe(wired)
    const placed = writeLayout(wired, new Map([['imu', { x: 1, y: 2 }]]))!
    expect(formatSpec(placed)).toBe(placed)
    const smaller = deleteSelection(placed, { nodes: ['gps', 'lister'], inputs: [] })!
    expect(formatSpec(smaller)).toBe(smaller)
  })
})
