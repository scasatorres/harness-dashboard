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

describe('the defect log in a body', () => {
  const counts = { blocking: 0, important: 1, minor: 2 }
  const row = { date: '2026-03-10', project: 'demo', pr: 'https://example.com/demo/pull/1', coder: counts, qa: null, reconstructed: false }
  const parse = (change: object, log: object = {}) => parseIngest({ defects: { rows: [{ ...row, ...change }], skippedRows: 0, ...log } })

  it('is accepted as it is', () => {
    expect(parse({})).toHaveProperty('payload')
    expect(parseIngest({ defects: { rows: [], skippedRows: 0 } })).toHaveProperty('payload')
  })

  it.each([
    ['an http address', { pr: 'http://example.com/demo/pull/1' }],
    ['a script address', { pr: 'javascript:alert(1)' }],
    ['a negative count', { coder: { ...counts, minor: -1 } }],
    ['an unknown field in a row', { note: 'x' }],
    ['an unknown field in the counts', { qa: { ...counts, note: 'x' } }],
    ['a date that does not exist', { date: '2026-02-30' }],
  ])('is rejected with %s', (_, change) => {
    expect(parse(change)).toHaveProperty('invalid')
  })

  it('is rejected with a negative number of skipped rows or an unknown field', () => {
    expect(parse({}, { skippedRows: -1 })).toHaveProperty('invalid')
    expect(parse({}, { path: 'x' })).toHaveProperty('invalid')
  })
})
