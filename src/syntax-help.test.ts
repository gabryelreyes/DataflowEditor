import { describe, expect, it } from 'vitest'
import { parseSpec } from './core/parse'
import { SAMPLE_YAML, STARTER_YAML } from './sample'
import { HELP_TOPICS } from './syntax-help'

const examples = HELP_TOPICS.flatMap((topic) => (topic.example ? [{ tab: topic.tab, example: topic.example }] : []))
const exampleOf = (tab: string) => parseSpec(examples.find((topic) => topic.tab === tab)!.example)
const errorsOf = (text: string) => parseSpec(text).diagnostics.filter((d) => d.severity === 'error')

describe('syntax help', () => {
  it.each(examples)('example "$tab" is a valid spec', ({ example }) => {
    expect(parseSpec(example).graph).not.toBeNull()
    expect(errorsOf(example)).toEqual([])
  })

  it('shows a wired and an open input side by side', () => {
    const { graph, diagnostics } = exampleOf('Wiring')
    expect(graph?.sources.size).toBe(1)
    expect(diagnostics.map((d) => d.message)).toEqual(['`detector` has no source for `config`.'])
  })

  it('writes every port as `name: type`', () => {
    for (const { example } of examples) expect(example).not.toMatch(/(requires|produces):\s*\[/)
    expect(SAMPLE_YAML + STARTER_YAML).not.toMatch(/(requires|produces):\s*\[/)
  })

  it('shows several ports of one type on a node', () => {
    const { graph } = exampleOf('Ports')
    expect(graph?.nodes.get('camera')?.produces.map((port) => port.type)).toEqual(['image', 'image'])
    expect(graph?.nodes.get('fusion')?.requires.map((port) => port.type)).toEqual(['pose', 'pose'])
  })

  it('quotes a reference to a node whose name needs quotes', () => {
    expect(exampleOf('Names').graph?.sources.size).toBe(1)
  })
})

describe('built-in documents', () => {
  it('are valid specs', () => {
    expect(errorsOf(SAMPLE_YAML)).toEqual([])
    expect(parseSpec(STARTER_YAML).diagnostics.map((d) => d.message)).toEqual(['`sink` has no source for `in`.'])
  })

  it('the sample has a node with two inputs of one type, both wired', () => {
    const graph = parseSpec(SAMPLE_YAML).graph!
    expect(graph.nodes.get('fusion')?.requires).toEqual([
      { name: 'pose_gps', type: 'pose' },
      { name: 'pose_odom', type: 'pose' },
    ])
    expect(graph.sources.get('fusion\npose_odom')).toEqual({ node: 'odometry', port: 'pose' })
    expect(graph.sources.get('fusion\npose_gps')).toEqual({ node: 'gps_localizer', port: 'pose' })
  })

  it('the sample shows an input with one candidate, one with several and one with none', () => {
    const open = parseSpec(SAMPLE_YAML).diagnostics.map((d) => [d.message, d.detail])
    expect(open).toEqual([
      ['`gps_localizer` has no source for `imu`.', 'Candidates: imu.data'],
      ['`planner` has no source for `pose`.', 'Candidates: odometry.pose, gps_localizer.pose, fusion.pose'],
      ['`logger` has no source for `diagnostics`.', 'No node produces this type.'],
    ])
  })

  it('has a topic on groups whose example groups two nodes', () => {
    const { graph } = exampleOf('Groups')
    expect([...graph!.groups]).toEqual([['vision', ['camera', 'detector']]])
  })

  it('the sample has a group', () => {
    expect(parseSpec(SAMPLE_YAML).graph!.groups.get('sensors')).toEqual(['imu', 'gps', 'wheel_encoder'])
    expect(errorsOf(SAMPLE_YAML)).toEqual([])
  })
})
