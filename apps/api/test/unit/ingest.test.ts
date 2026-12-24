import { describe, expect, it, vi } from 'vitest'
import { buildSkills } from '@harness-dashboard/shared'
import { createIngest } from '../../src/services/ingest'
import { parseIngest } from '../../src/services/ingest-schema'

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

describe('ingest service', () => {
  const catalog = { skills: ['alpha'], preloadedBy: {} }

  it('saves a valid body exactly once', async () => {
    const save = vi.fn(async () => {})
    expect(await createIngest({ ingest: save })({ catalog })).toEqual({ ok: true })
    expect(save.mock.calls).toEqual([[{ catalog }]])
  })

  it('says where an invalid body is wrong and saves nothing', async () => {
    const save = vi.fn(async () => {})
    const ingest = createIngest({ ingest: save })
    expect(await ingest({ catalog, quota: [{ at: -1 }] })).toEqual({ invalid: 'body.quota[0].at' })
    expect(await ingest(undefined)).toEqual({ invalid: 'body' })
    expect(save).not.toHaveBeenCalled()
  })
})
