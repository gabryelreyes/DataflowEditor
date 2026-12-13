import { describe, expect, it } from 'vitest'
import { parseSpec } from './core/parse'
import { HELP_TOPICS } from './syntax-help'

const examples = HELP_TOPICS.flatMap((topic) => (topic.example ? [{ tab: topic.tab, example: topic.example }] : []))

describe('syntax help', () => {
  it.each(examples)('example "$tab" is a valid spec', ({ example }) => {
    const { graph, diagnostics } = parseSpec(example)
    expect(graph).not.toBeNull()
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  })

  it('shows a wired and an open input side by side', () => {
    const wiring = examples.find((topic) => topic.tab === 'Wiring')!
    const { graph, diagnostics } = parseSpec(wiring.example)
    expect(graph?.sources.size).toBe(1)
    expect(diagnostics.map((d) => d.message)).toEqual(['`detector` has no source for `config`.'])
  })
})
