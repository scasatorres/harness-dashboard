// @vitest-environment happy-dom
import { buildAgents, buildDefects, buildLearnings, noLearnings, type DefectRow, type Period, type UsageSummary } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_FILTERS, filters } from '../src/composables/filters'
import { META } from '../src/composables/meta'
import { refreshNow } from '../src/composables/useResource'
import QualityView from '../src/views/QualityView.vue'

// Everything here is invented.
const row = (n: number, coder: number): DefectRow => ({
  date: `2020-01-${String(n).padStart(2, '0')}`,
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: { blocking: 0, important: coder, minor: 0 },
  qa: null,
  reconstructed: false,
})

const session = (agent: string, model: string): UsageSummary => ({
  schemaVersion: 4,
  id: agent,
  project: 'demo',
  isTest: false,
  parts: {
    main: {
      agent,
      firstAt: null,
      lastAt: null,
      skills: [],
      skippedLines: 0,
      aiTitle: null,
      customTitle: null,
      costState: null,
      foreignMessages: false,
      prs: [],
      usage: [
        {
          day: '2020-01-02',
          model,
          longPrompt: false,
          usOnly: false,
          fast: false,
          webSearches: 0,
          input: 1_000_000,
          cacheWrite5m: 0,
          cacheWrite1h: 0,
          cacheRead: 0,
          output: 0,
        },
      ],
    },
  },
})

let unmount = () => {}
async function show({
  rows = [] as DefectRow[],
  sessions = [] as UsageSummary[],
  period = 'all' as Period,
  skippedRows = 0,
  notes = noLearnings(),
  fail = (_url: string): boolean => false,
} = {}) {
  Object.assign(filters, DEFAULT_FILTERS, { period })
  vi.stubGlobal('fetch', async (url: string) => {
    if (fail(url)) return new Response('', { status: 500 })
    return Response.json(
      url.startsWith('/api/agents')
        ? buildAgents(sessions, { ...filters })
        : url.startsWith('/api/learnings')
          ? buildLearnings(notes, { ...filters })
          : buildDefects({ rows, skippedRows }, [], { ...filters }, 0.5),
    )
  })
  const wrapper = mount(QualityView, {
    attachTo: document.body,
    global: { provide: { [META as symbol]: { data: shallowRef({ projects: ['demo'], vaultAvailable: true }) } } },
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

afterEach(() => {
  unmount()
  vi.unstubAllGlobals()
  Object.assign(filters, DEFAULT_FILTERS)
})

const text = (s: string) => s.replace(/\s+/g, ' ')

describe('quality screen', () => {
  it('opens with the status of both agents', async () => {
    const wrapper = await show({ rows: [row(1, 1)] })
    const states = text(wrapper.get('.states').text())
    expect(states).toContain('coderFaltan datos1 pull request de 20 para comparar.')
    expect(states).toContain('qaFaltan datos0 pull requests de 20 para comparar.')
  })

  it('does not claim nothing is pending without a log', async () => {
    const wrapper = await show()
    expect(wrapper.get('.pending').text()).not.toContain('Nada pendiente')
    expect(wrapper.get('.states').text()).toContain('Sin registro de defectos todavía.')
    expect(wrapper.find('.states a').exists()).toBe(false)
  })

  it('says nothing is pending when every pull request is logged', async () => {
    const wrapper = await show({ rows: [row(1, 1)] })
    expect(wrapper.get('.pending').text()).toContain('Nada pendiente.')
  })

  it('says an unreadable log cannot be read, not that there is none', async () => {
    const wrapper = await show({ skippedRows: 1 })
    for (const block of ['.states', '.pending', '.defects']) {
      expect(wrapper.get(block).text()).toContain('no se puede leer')
    }
    expect(wrapper.text()).not.toContain('Sin registro')
    expect(wrapper.text()).not.toContain('Todavía no hay registro')
  })

  it('does not offer the whole period when there has never been a pull request of coder or qa', async () => {
    const wrapper = await show({ rows: [{ ...row(1, 0), coder: null }], period: '7d' })
    expect(wrapper.get('.defects .empty').text()).toContain('no hay cifras por proyecto')
    expect(wrapper.find('.defects .empty button').exists()).toBe(false)
  })

  it('moves the focus to the heading of each block from the links', async () => {
    const wrapper = await show({ rows: [row(1, 1)] })
    for (const id of ['defects-title', 'cost-title']) {
      await wrapper.get(`a[href="#${id}"]`).trigger('click')
      expect(document.activeElement).toBe(wrapper.get(`#${id}`).element)
    }
  })

  it('moves the focus to the chart of the chosen agent', async () => {
    const wrapper = await show({ rows: [row(1, 1)] })
    await wrapper.get('a[href="#defects-qa"]').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('h3#defects-qa').element)
  })

  it('gives the percentage of clean pull requests and the figures of each project', async () => {
    const wrapper = await show({ rows: [row(1, 0), row(2, 3), row(3, 0)] })
    expect(text(wrapper.get('.clean').text())).toBe('67 % de pull requests limpios: 2 de 3 en total.')
    expect(text(wrapper.get('.projects tbody tr').text())).toBe('demo33no trabajó2 (67 %)')
    expect(wrapper.find('.projects tfoot').exists()).toBe(false)
  })

  it('offers the whole period when it has no pull requests', async () => {
    const wrapper = await show({ rows: [row(1, 0)], period: '7d' })
    const empty = wrapper.get('.defects .empty')
    expect(empty.text()).toContain('Ningún pull request de coder o qa en 7 días')
    const button = empty.get<HTMLButtonElement>('button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(filters.period).toBe('all')
    expect(document.activeElement).toBe(wrapper.get('.defects').element)
  })

  it('shows the cost of building and checking and their proportion', async () => {
    const wrapper = await show({ sessions: [session('coder', 'claude-opus-4-8'), session('qa', 'claude-opus-4-8')] })
    const spend = text(wrapper.get('.spend').text())
    expect(spend).toContain('Por cada dólar construyendo, 1,00 comprobando.')
    expect(spend).toContain('pr-reviewersin gasto')
    expect(wrapper.get('.split').attributes('aria-label')).toBe('Construir 50\u202f%, comprobar 50\u202f%')
  })

  it('warns of a model without price instead of giving a proportion', async () => {
    const wrapper = await show({ sessions: [session('coder', 'claude-opus-4-8'), session('qa', 'modelo-nuevo-1')] })
    const spend = text(wrapper.get('.spend').text())
    expect(spend).toContain('qa usó modelo-nuevo-1, sin precio: 1,0 M tokens quedan fuera.')
    expect(spend).toContain('qasin precio')
    expect(spend).not.toContain('0,00')
    expect(wrapper.find('.split').exists()).toBe(false)
  })

  it('says in a sentence that nothing of the spend has a price', async () => {
    const wrapper = await show({ sessions: [session('coder', 'modelo-nuevo-1')] })
    expect(text(wrapper.get('.spend .total').text())).toBe(
      'Nada de lo gastado en total tiene precio: no se puede calcular el total.',
    )
  })

  it('warns of unreadable lines that can leave the spend short', async () => {
    const short = session('coder', 'claude-opus-4-8')
    short.parts.main!.skippedLines = 1
    const wrapper = await show({ sessions: [short] })
    expect(text(wrapper.get('.spend .notice').text())).toContain('Se ha omitido 1 línea ilegible en 1 sesión.')
  })

  it('keeps the spend when the defects cannot be read', async () => {
    const wrapper = await show({ sessions: [session('coder', 'claude-opus-4-8')], fail: (url) => url.startsWith('/api/defects') })
    expect(wrapper.get('[aria-labelledby=state-title] [role=alert]').text()).toContain('No se ha podido calcular el estado.')
    expect(wrapper.get('.pending [role=alert]').text()).toContain('Puede faltar algo en esta lista')
    expect(wrapper.get('.spend .total').text()).toContain('en total')
  })

  it('keeps the defects when the spend cannot be read, and the focus on a retry that works', async () => {
    let failing = true
    const wrapper = await show({ rows: [row(1, 1)], fail: (url) => failing && url.startsWith('/api/agents') })
    expect(wrapper.find('.states').exists()).toBe(true)
    const retry = wrapper.get<HTMLButtonElement>('.spend [role=alert] button')
    failing = false
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.spend [role=alert]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.spend').element)
  })

  it('warns by the status and the pending items when a later read fails', async () => {
    let failing = false
    const wrapper = await show({ rows: [row(1, 1)], fail: (url) => failing && url.startsWith('/api/defects') })
    const notice = () => wrapper.findAll('[role=alert]').filter((a) => a.text().includes('pueden estar atrasados'))
    expect(notice()).toHaveLength(0)
    failing = true
    refreshNow()
    await flushPromises()
    expect(notice()).toHaveLength(1)
    failing = false
    const retry = notice()[0]!.get<HTMLButtonElement>('button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(notice()).toHaveLength(0)
    expect(document.activeElement).not.toBe(document.body)
  })
})
