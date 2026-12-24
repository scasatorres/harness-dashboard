import { describe, expect, it } from 'vitest'
import { buildSkills } from '@harness-dashboard/shared'
import { parseIngest } from '../../src/services/ingest-payload'

describe('data keys named like object properties', () => {
  it('accepts them as skill names', () => {
    const catalog = { skills: ['prototype', 'constructor'], preloadedBy: { prototype: ['a'], constructor: ['b'] } }
    expect(parseIngest({ catalog })).toEqual({ payload: { catalog } })
    const polluting = JSON.parse('{"catalog":{"skills":[],"preloadedBy":{"__proto__":["a"]}}}')
    expect(parseIngest(polluting)).toHaveProperty('invalid')
  })

  it('does not take them for preloaded skills', () => {
    const skills = buildSkills([], { skills: ['constructor'], preloadedBy: {} }, [], {
      period: 'all',
      project: null,
      includeTests: false,
    })
    expect(skills.chosen[0]).toMatchObject({ name: 'constructor', preloadedBy: [] })
  })
})
