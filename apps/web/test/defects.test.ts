// @vitest-environment happy-dom
import { buildDefects, buildLearnings, noLearnings, type DefectRow, type Period, type UsageSummary } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_FILTERS, filters } from '../src/composables/filters'
import { META } from '../src/composables/meta'
import { session } from '../src/composables/session'
import QualityView from '../src/views/QualityView.vue'

// Everything here is invented.
const row = (n: number, coder: number): DefectRow => ({
  date: `2020-01-${String(n).padStart(2, '0')}`,
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: { blocking: 0, important: coder, minor: 2 },
  qa: null,
  reconstructed: n === 1,
})

/** A coder session, long finished, that opened the pull requests 101 onwards. */
const coderSession = (prs: number): UsageSummary => ({
  schemaVersion: 4,
  id: 'one',
  project: 'demo',
  isTest: false,
  parts: {
    main: {
      agent: 'coder',
      firstAt: null,
      lastAt: '2020-01-05T10:00:00Z',
      usage: [],
      skills: [],
      skippedLines: 0,
      aiTitle: null,
      customTitle: null,
      costState: null,
      foreignMessages: false,
      prs: Array.from({ length: prs }, (_, i) => ({
        number: 101 + i,
        url: `https://example.com/acme/demo-repo/pull/${101 + i}`,
        repository: 'acme/demo-repo',
      })),
    },
  },
})

let unmount = () => {}
async function show(
  rows: DefectRow[],
  { skippedRows = 0, fail = (): boolean => false, period = 'all' as Period, sessions = [] as UsageSummary[] } = {},
) {
  Object.assign(filters, DEFAULT_FILTERS, { period })
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('/api/agents')
      ? Response.json({ filters: { ...filters }, agents: [], unpricedModels: [], skipped: { lines: 0, sessions: 0 } })
      : url.startsWith('/api/learnings')
      ? Response.json(buildLearnings(noLearnings(), { ...filters }))
      : fail()
      ? new Response('', { status: 500 })
      : Response.json(buildDefects({ rows, skippedRows }, sessions, { ...filters }, 0.5)),
  )
  const wrapper = mount(QualityView, {
    attachTo: document.body,
    global: { provide: { [META as symbol]: { data: shallowRef({ vaultAvailable: true }) } } },
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

afterEach(() => {
  unmount()
  vi.unstubAllGlobals()
  Object.assign(filters, DEFAULT_FILTERS)
  session.clientId = ''
})

describe('defects on the quality screen', () => {
  it('says there is no log yet', async () => {
    const wrapper = await show([])
    expect(wrapper.text()).toContain('Todavía no hay registro de defectos')
    expect(wrapper.find('.defects .agent').exists()).toBe(false)
  })

  it('shows the first three unlogged pull requests and folds the rest', async () => {
    const wrapper = await show([row(1, 1)], { sessions: [coderSession(5)] })
    const notice = wrapper.get('.unlogged')
    expect(wrapper.get('.pend > summary').text()).toBe('Pull requests sin anotar5')
    expect(notice.text()).toContain('No cuentan en los gráficos ni en las medias.')
    expect(notice.findAll(':scope > ul a').map((a) => a.text())).toEqual(['demo-repo #105', 'demo-repo #104', 'demo-repo #103'])
    expect(notice.get('summary').text()).toBe('Ver los otros 2')
    expect(notice.findAll('details a').map((a) => a.attributes('href'))).toEqual([
      'https://example.com/acme/demo-repo/pull/102',
      'https://example.com/acme/demo-repo/pull/101',
    ])
  })

  it('speaks of one unlogged pull request in the singular, without folding', async () => {
    const notice = (await show([row(1, 1)], { sessions: [coderSession(1)] })).get('.unlogged')
    expect(notice.text()).toContain('No cuenta en')
    expect(notice.find('details').exists()).toBe(false)
  })

  it('says how many rows were skipped', async () => {
    const text = (await show([row(1, 1)], { skippedRows: 2 })).text()
    expect(text).toContain('2 filas del registro no se pueden leer')
  })

  it('does not give the cloud user a path of the Mac', async () => {
    session.clientId = 'invented'
    const text = (await show([row(1, 1)], { skippedRows: 1 })).text()
    expect(text).toContain('Revisa la nota Defectos.md en tu Mac.')
    expect(text).not.toContain('Aprendizajes/')
  })

  it('explains what is serious above the warning of skipped rows', async () => {
    const text = (await show([row(1, 1)], { skippedRows: 1 })).text()
    expect(text.indexOf('Graves son')).toBeLessThan(text.indexOf('no se puede leer'))
  })

  it('names the month in every date', async () => {
    const wrapper = await show([row(1, 0), row(2, 1)])
    expect(wrapper.get('.axis').text()).toContain('1 ene 2020')
    expect(wrapper.get('.point .body').text()).toContain('jue, 2 ene 2020')
    expect(wrapper.get('.astable table').text()).toContain('jue, 2 ene 2020')
  })

  it('can walk past a pull request logged twice', async () => {
    const wrapper = await show([row(1, 1), row(1, 2), row(2, 0)])
    const coder = wrapper.findAll('.agent')[0]!
    const bars = coder.findAll('.hits button')
    await bars[0]!.trigger('click')
    const next = coder.get('.step.next')
    await next.trigger('click')
    await next.trigger('click')
    expect(bars.map((b) => b.attributes('aria-pressed'))).toEqual(['false', 'false', 'true'])
  })

  it('draws the average of exactly ten pull requests', async () => {
    const wrapper = await show(Array.from({ length: 10 }, (_, i) => row(i + 1, 1)))
    expect(wrapper.findAll('.agent')[0]!.findAll('circle.avg-dot')).toHaveLength(1)
  })

  it('fails on its own, with a retry', async () => {
    const wrapper = await show([], { fail: () => true })
    expect(wrapper.get('.defects [role=alert]').text()).toContain('No se han podido leer los defectos')
    expect(wrapper.get('.defects [role=alert] button').text()).toBe('Reintentar')
  })

  it('shows the point, its minor defects and the table', async () => {
    const wrapper = await show([row(1, 0), row(2, 3)])
    const coder = wrapper.findAll('.agent')[0]!
    expect(coder.text()).toContain('Faltan datos')
    expect(coder.text()).toContain('Hay 2 pull requests y hacen falta 20 para comparar.')
    expect(coder.get('.point .body').text()).toContain('demo #2')
    expect(coder.get('.point .body').text()).toContain('3 defectos graves')
    expect(coder.get('.point .body').text()).toContain('2 menores')
    expect(coder.findAll('path.rebuilt')).toHaveLength(1)
    expect(coder.findAll('circle.pt')).toHaveLength(1)
    expect(wrapper.findAll('.agent')[1]!.text()).toContain('qa no ha trabajado en ningún pull request anotado.')
    expect(wrapper.get('.astable table').text()).toContain('0 bloqueantes, 3 importantes, 2 menores')
    expect(wrapper.get('.astable table').text()).toContain('no trabajó')
  })

  it('moves between pull requests with the keyboard and the arrow buttons', async () => {
    const wrapper = await show([row(1, 0), row(2, 1), row(3, 2)])
    const coder = wrapper.findAll('.agent')[0]!
    const bars = coder.findAll('.hits button')
    expect(bars.map((b) => b.attributes('tabindex'))).toEqual(['-1', '-1', '0'])
    expect(bars[0]!.attributes('aria-label')).toContain('demo #1: 0 bloqueantes, 0 importantes, 2 menores, reconstruida')

    await bars[2]!.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(document.activeElement).toBe(bars[0]!.element)
    expect(coder.get('.point .body').text()).toContain('demo #1')

    await coder.get('.step.next').trigger('click')
    expect(coder.get('.point .body').text()).toContain('demo #2')
    expect(bars.map((b) => b.attributes('tabindex'))).toEqual(['-1', '0', '-1'])
  })

  it('offers the whole period when the chosen one has no points', async () => {
    const wrapper = await show([row(1, 1)], { period: '7d' })
    const coder = wrapper.findAll('.agent')[0]!
    expect(coder.text()).toContain('Ningún pull request de coder en los últimos 7 días.')
    const button = coder.get<HTMLButtonElement>('button.link')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(filters.period).toBe('all')
    expect(coder.find('button.link').exists()).toBe(false)
    expect(document.activeElement).toBe(coder.element)
  })

  it('keeps the focus on the retry while it fails and moves it into the section when it works', async () => {
    let fail = true
    const wrapper = await show([row(1, 1)], { fail: () => fail })
    const retry = wrapper.get<HTMLButtonElement>('.defects [role=alert] button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(retry.element)

    fail = false
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.defects [role=alert]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.defects').element)
  })

  it('does not take the focus from outside the section', async () => {
    let fail = true
    const wrapper = await show([row(1, 1)], { fail: () => fail })
    const outside = document.body.appendChild(document.createElement('input'))
    outside.focus()
    fail = false
    await wrapper.get('.defects [role=alert] button').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
})
