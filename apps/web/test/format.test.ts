import { describe, expect, it } from 'vitest'
import { NB, formatDay, formatDuration, formatPercent, formatTokens, formatUsd } from '../src/lib/format'
import { familyOf, modelName } from '../src/lib/models'

describe('figures', () => {
  it('formats money the Spanish way and never shows an unknown price as 0', () => {
    expect(formatUsd(1234.5)).toBe(`1.234,50${NB}US$`)
    expect(formatUsd(null)).toBe('sin precio')
    expect(formatUsd(0.001)).toBe(`<0,01${NB}US$`)
    expect(formatUsd(0)).toBe(`0,00${NB}US$`)
  })
  it('formats percentages, tokens and durations', () => {
    expect(formatPercent(34.12)).toBe(`34,1${NB}%`)
    expect(formatPercent(null)).toBe('sin precio')
    expect(formatTokens(900)).toBe('900')
    expect(formatTokens(420_000)).toBe(`420${NB}k`)
    expect(formatTokens(8_400_000)).toBe(`8,4${NB}M`)
    expect(formatTokens(999_600)).toBe(`1,0${NB}M`)
    expect(formatDuration(30)).toBe(`<1${NB}min`)
    expect(formatDuration(72 * 60)).toBe(`1${NB}h 12${NB}min`)
    expect(formatDuration(65 * 3600)).toBe(`2${NB}días y 17${NB}h`)
  })
  it('names recent days by weekday and older ones by month', () => {
    const now = new Date(2026, 11, 23, 15)
    expect(formatDay('2026-12-23', now)).toBe('mié 23')
    expect(formatDay('2026-11-12', now)).toBe('12 nov')
    expect(formatDay('2025-11-12', now)).toBe('12 nov 2025')
  })
})

describe('models', () => {
  it('turns ids into readable names', () => {
    expect(modelName('claude-sonnet-5-6')).toBe('Sonnet 5.6')
    expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(modelName('claude-sonnet-6-0-preview')).toBe('Sonnet 6.0 preview')
    expect(modelName('<synthetic>')).toBe('<synthetic>')
    expect(familyOf('claude-fable-5-2')).toBe('other')
    expect(familyOf('claude-opus-5-6')).toBe('opus')
  })
})
