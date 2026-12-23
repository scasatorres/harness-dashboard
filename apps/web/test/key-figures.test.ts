// @vitest-environment happy-dom
import type { Comparison, OverviewResponse } from '@harness-dashboard/shared'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import KeyFigures from '../src/components/KeyFigures.vue'

// Invented figures.
type Ready = Extract<Comparison, { status: 'ready' }>
const ready = (over: Partial<Ready> = {}): Comparison => ({
  status: 'ready',
  days: 7,
  current: { from: '2026-12-16', to: '2026-12-22' },
  previous: { from: '2026-12-09', to: '2026-12-15' },
  cost: { current: 36.1, previous: 32.15, changePercentage: 12.286 },
  sessions: { current: 12, previous: 15, changePercentage: -20 },
  ...over,
})

function show(comparison: Comparison, over: Partial<OverviewResponse> = {}) {
  const overview = {
    filters: { period: comparison.status === 'all' ? 'all' : '7d', project: null, includeTests: false },
    total: { costUsd: 41.8 },
    figures: { sessions: 14, costPerSessionUsd: 2.99, cacheUsePercentage: 87.4 },
    comparison,
    ...over,
  } as OverviewResponse
  const wrapper = mount(KeyFigures, { props: { overview } })
  const cards = wrapper.findAll('dl > div').map((d) => d.text().replace(/\s+/g, ' '))
  return { wrapper, cards, text: wrapper.text().replace(/\s+/g, ' ') }
}

describe('key figures', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 24, 12) }))
  afterEach(() => void vi.useRealTimers())

  it('shows the four figures and each change with sign, text and icon', () => {
    const { cards, text, wrapper } = show(ready())
    expect(cards[0]).toContain('Coste equivalente en 7 días41,80 US$')
    expect(cards[0]).toContain('+12,3 % que los 7 días anterioresDe 32,15 a 36,10 US$')
    expect(cards[1]).toContain('−20,0 % que los 7 días anterioresDe 15 a 12 sesiones')
    expect(cards[2]).toContain('2,99 US$41,80 US$ entre 14 sesiones')
    expect(cards[3]).toContain('87,4 %de la entrada se leyó de caché')
    expect(wrapper.findAll('.delta svg')).toHaveLength(2)
    expect(text).toContain('Se comparan solo días cerrados: del 16 al 22 dic frente a del 9 al 15 dic.')
    expect(text).toContain('precio de lista de la API')
  })

  it('says when nothing changed', () => {
    const { cards } = show(
      ready({
        cost: { current: 36.1, previous: 36.1, changePercentage: 0 },
        sessions: { current: 1, previous: 1, changePercentage: 0 },
      }),
    )
    expect(cards[0]).toContain('Igual que los 7 días anteriores36,10 US$ en ambos')
    expect(cards[1]).toContain('Igual que los 7 días anteriores1 sesión en ambos')
  })

  it.each([
    [{ status: 'all' }, '«Todo» no tiene periodo anterior.'],
    [{ status: 'short', neededDays: 60, availableDays: 42 }, 'Hacen falta 60 días cerrados de datos y hay 42 (hoy no cuenta).'],
  ] as const)('gives the reason on both figures: %o', (comparison, why) => {
    const { cards, text } = show(comparison)
    expect(cards[0]).toContain(`Sin comparación. ${why}`)
    expect(cards[1]).toContain(`Sin comparación. ${why}`)
    expect(text).not.toContain('Se comparan')
    expect(text).not.toMatch(/(^|\s)[+−]?0,0 %/)
  })

  it.each([
    ['previous-free', 'Los 7 días anteriores no tuvieron coste.'],
    ['previous-unpriced', 'El coste de los 7 días anteriores no tiene precio.'],
    ['previous-partly-unpriced', 'Hay tokens sin precio en los 7 días anteriores.'],
    ['current-unpriced', 'Hay tokens sin precio en los 7 días hasta ayer.'],
  ] as const)('gives the reason for no cost comparison and keeps sessions: %s', (reason, why) => {
    const { cards, text } = show(ready({ cost: { reason } }))
    expect(cards[0]).toContain(`Sin comparación. ${why}`)
    expect(cards[1]).toContain('−20,0 %')
    expect(text).toContain('Se comparan solo días cerrados')
  })

  it('gives both reasons and no dates when nothing is compared', () => {
    const { cards, text } = show(ready({ cost: { reason: 'previous-free' }, sessions: { reason: 'previous-empty' } }))
    expect(cards[1]).toContain('Sin comparación. Los 7 días anteriores no tuvieron sesiones.')
    expect(text).not.toContain('Se comparan')
  })

  it('does not write a previous cost under a cent as zero', () => {
    const { cards } = show(ready({ cost: { current: 36.1, previous: 0.002, changePercentage: 1_804_900 } }))
    expect(cards[0]).toContain('De <0,01 US$ a 36,10 US$')
  })

  it('warns when the deployed copy has received nothing for a whole compared day', () => {
    const notice = 'Sin envíos desde el lun 21. Si usaste Claude después, esos días faltan en la comparación.'
    const sentOn = (day: number) => show(ready(), { syncedAt: new Date(2026, 11, day, 18).toISOString() }).text
    expect(sentOn(21)).toContain(notice)
    // Sent on the last compared day, or today: nothing to warn about.
    expect(sentOn(22)).not.toContain('Sin envíos')
    expect(sentOn(24)).not.toContain('Sin envíos')
    // The local panel has no deliveries, and without a comparison there is nothing it could distort.
    expect(show(ready()).text).not.toContain('Sin envíos')
    expect(show({ status: 'all' }, { syncedAt: new Date(2026, 11, 1).toISOString() }).text).not.toContain('Sin envíos')
  })

  it('names what is missing instead of showing zero', () => {
    const { cards } = show(ready(), {
      total: { costUsd: null } as OverviewResponse['total'],
      figures: { sessions: 2, costPerSessionUsd: null, cacheUsePercentage: null },
    })
    expect(cards[0]).toContain('sin precio')
    expect(cards[2]).toContain('sin datosno se puede calcular: hay tokens sin precio')
    expect(cards[3]).toContain('sin datos')
  })
})
