import { describe, expect, it } from 'vitest'
import { writeLayout } from './edit'
import { freeGroupName, groupNodes, joinGroup, leaveGroup, renameGroup, ungroup } from './group-edit'
import { parseSpec } from './parse'

const GROUPED = `nodes:
  a: { produces: { t: t } }
  b: { requires: { t: t } }
  c: { requires: { t: t } }

wires:
  b.t: a.t

groups:
  g: [a, b]   # the pair
`
/** The spec above without its groups. */
const PLAIN = GROUPED.slice(0, GROUPED.indexOf('\ngroups:'))
const PLACED = writeLayout(
  GROUPED,
  new Map([
    ['a', { x: 100, y: 60 }],
    ['b', { x: 400, y: 20 }],
    ['c', { x: 0, y: 300 }],
  ]),
)!

const placesOf = (text: string) => new Map(parseSpec(text).graph!.positions)

function changedLines(before: string, after: string): [string, string][] {
  const a = before.split('\n')
  const b = after.split('\n')
  expect(b.length).toBe(a.length)
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line, b[i] ?? ''] as [string, string]]))
}

describe('freeGroupName', () => {
  it('names new groups group1, group2, … past taken names', () => {
    expect(freeGroupName(parseSpec(GROUPED).graph!)).toBe('group1')
    const taken = GROUPED.replace('  g:', '  group1:').replace('  c:', '  group2:')
    expect(freeGroupName(parseSpec(taken).graph!)).toBe('group3')
  })
})

describe('groupNodes', () => {
  it('creates the section after the wires', () => {
    expect(groupNodes(PLAIN, ['c', 'a'])).toBe(`${PLAIN}\ngroups:\n  group1: [c, a]\n`)
  })

  it('creates the section after the nodes when there are no wires', () => {
    const bare = PLAIN.slice(0, PLAIN.indexOf('\nwires:'))
    expect(groupNodes(bare, ['a'])).toBe(`${bare}\ngroups:\n  group1: [a]\n`)
  })

  it('puts the section before a saved layout', () => {
    const placed = writeLayout(PLAIN, new Map([['a', { x: 10, y: 20 }], ['c', { x: 50, y: 5 }]]))!
    expect(groupNodes(placed, ['a', 'c'])).toBe(
      `${PLAIN}\ngroups:\n  group1: [a, c]\n\nlayout:\n  group1: { x: 10, y: 5 }\n  a: { x: 0, y: 15 }\n  c: { x: 40, y: 0 }\n`,
    )
  })

  it('moves nodes from their old group to the new one and drops the group it empties', () => {
    expect(groupNodes(GROUPED, ['b', 'c'])).toBe(
      GROUPED.replace('  g: [a, b]   # the pair\n', '  g: [a]   # the pair\n  group1: [b, c]\n'),
    )
    expect(groupNodes(GROUPED, ['a', 'b'])).toBe(GROUPED.replace('  g: [a, b]   # the pair\n', '  group1: [a, b]\n'))
  })

  it('quotes names that need it', () => {
    const spaced = PLAIN.replace('  c:', '  "front camera":')
    const result = groupNodes(spaced, ['front camera'], new Map([['front camera', { x: 1, y: 2 }]]))!
    expect(result).toContain('groups:\n  group1: ["front camera"]\n')
    expect(result).toContain('layout:\n  group1: { x: 1, y: 2 }\n  "front camera": { x: 0, y: 0 }\n')
    expect(parseSpec(result).graph!.groups.get('group1')).toEqual(['front camera'])
  })

  it('refuses nodes that do not exist, and none at all', () => {
    expect(groupNodes(GROUPED, [])).toBeNull()
    expect(groupNodes(GROUPED, ['nobody'])).toBeNull()
  })
})

describe('joinGroup, leaveGroup, ungroup', () => {
  it('keeps every node where it is when positions are saved', () => {
    for (const result of [
      groupNodes(PLACED, ['b', 'c'])!,
      joinGroup(PLACED, 'g', ['c'])!,
      leaveGroup(PLACED, ['a'])!,
      ungroup(PLACED, 'g')!,
    ]) {
      expect(placesOf(result)).toEqual(placesOf(PLACED))
    }
    expect(leaveGroup(PLACED, ['a'])).toContain(
      'layout:\n  g: { x: 400, y: 20 }\n  b: { x: 0, y: 0 }\n  a: { x: 100, y: 60 }\n',
    )
  })

  it('does not create a layout section on its own', () => {
    expect(joinGroup(GROUPED, 'g', ['c'])).toBe(GROUPED.replace('[a, b]', '[a, b, c]'))
    expect(ungroup(GROUPED, 'g')).not.toContain('layout:')
  })

  it('saves the positions it is given', () => {
    const result = joinGroup(
      GROUPED,
      'g',
      ['c'],
      new Map([
        ['a', { x: 0, y: 0 }],
        ['b', { x: 50, y: 0 }],
        ['c', { x: 20, y: 40 }],
      ]),
    )!
    expect(result).toContain('layout:\n  g: { x: 0, y: 0 }\n  a: { x: 0, y: 0 }\n  b: { x: 50, y: 0 }\n  c: { x: 20, y: 40 }\n')
  })

  it('joining the group a node is already in changes nothing', () => {
    expect(joinGroup(GROUPED, 'g', ['a'])).toBe(GROUPED)
  })

  it('removes the section with its last group', () => {
    expect(ungroup(GROUPED, 'g')).toBe(PLAIN)
    expect(leaveGroup(GROUPED, ['a', 'b'])).toBe(PLAIN)
  })

  it('refuses nodes and groups that do not exist', () => {
    expect(joinGroup(GROUPED, 'nobody', ['c'])).toBeNull()
    expect(joinGroup(GROUPED, 'g', ['nobody'])).toBeNull()
    expect(leaveGroup(GROUPED, ['nobody'])).toBeNull()
    expect(ungroup(GROUPED, 'nobody')).toBeNull()
  })

  it('still works on groups written in a way it cannot edit in place', () => {
    const flow = GROUPED.replace('groups:\n  g: [a, b]   # the pair\n', 'groups: { g: [a, b] }\n')
    expect(parseSpec(flow).graph!.groups.get('g')).toEqual(['a', 'b'])
    expect([...parseSpec(joinGroup(flow, 'g', ['c'])!).graph!.groups]).toEqual([['g', ['a', 'b', 'c']]])
    expect(parseSpec(ungroup(flow, 'g')!).graph!.groups.size).toBe(0)
    expect([...parseSpec(renameGroup(flow, 'g', 'h')!).graph!.groups]).toEqual([['h', ['a', 'b']]])
  })

  it('never touches nodes or wires', () => {
    for (const result of [
      groupNodes(PLACED, ['a', 'c'])!,
      joinGroup(PLACED, 'g', ['c'])!,
      leaveGroup(PLACED, ['b'])!,
      ungroup(PLACED, 'g')!,
    ]) {
      expect(result.startsWith(PLAIN)).toBe(true)
    }
  })
})

describe('renameGroup', () => {
  it('renames a group and its position, quoting what needs it', () => {
    const result = renameGroup(PLACED, 'g', 'Jira tools')!
    expect(changedLines(PLACED, result)).toEqual([
      ['  g: [a, b]   # the pair', '  "Jira tools": [a, b]   # the pair'],
      ['  g: { x: 100, y: 20 }', '  "Jira tools": { x: 100, y: 20 }'],
    ])
    expect(parseSpec(result).graph!.groups.get('Jira tools')).toEqual(['a', 'b'])
    expect(placesOf(result)).toEqual(placesOf(PLACED))
    expect(renameGroup(result, 'Jira tools', 'g')).toBe(PLACED)
  })

  it('refuses a group name that is empty, taken, or a node', () => {
    expect(renameGroup(GROUPED, 'g', '')).toBeNull()
    expect(renameGroup(GROUPED, 'g', 'c')).toBeNull()
    expect(renameGroup(`${GROUPED}  h: [c]\n`, 'g', 'h')).toBeNull()
    expect(renameGroup(GROUPED, 'nobody', 'x')).toBeNull()
    expect(renameGroup(GROUPED, 'g', 'g')).toBe(GROUPED)
  })
})
