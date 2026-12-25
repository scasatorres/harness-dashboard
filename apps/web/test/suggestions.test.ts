// @vitest-environment happy-dom
import { buildAgents, buildDefects, buildLearnings, noLearnings, type DefectRow, type Lesson } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_FILTERS, filters } from '../src/composables/filters'
import { META } from '../src/composables/meta'
import QualityView from '../src/views/QualityView.vue'

// Everything here is invented.
const day = (n: number) => new Date(Date.UTC(2020, 0, n)).toISOString().slice(0, 10)
const row = (n: number, serious: number, extra: Partial<DefectRow> = {}): DefectRow => ({
  date: day(n),
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: { blocking: 0, important: serious, minor: 0 },
  qa: null,
  reconstructed: false,
  ...extra,
})
const lesson = (text: string, added: string | null): Lesson => ({
  text,
  scope: 'general',
  times: 1,
  projects: ['demo'],
  added,
  repeated: null,
  state: 'activa',
})

let unmount = () => {}
async function show(rows: DefectRow[], lessons: Lesson[], { learningsFail = false } = {}) {
  const log = { rows, skippedRows: 0 }
  const notes = { ...noLearnings(), coder: { rows: lessons, skippedRows: 0, unreadable: false } }
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/learnings')) {
      return learningsFail ? new Response('', { status: 500 }) : Response.json(buildLearnings(notes, { ...filters }, log))
    }
    if (url.startsWith('/api/agents')) return Response.json(buildAgents([], { ...filters }))
    return Response.json(buildDefects(log, [], { ...filters }, 0.5))
  })
  Object.assign(filters, DEFAULT_FILTERS, { period: 'all' })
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
})

describe('who finds, suggestions and hints on the quality screen', () => {
  it('shares the origins with counts and percentages, saying over how many', async () => {
    const found = { qa: 1, review: 3, designer: 0, ci: 0, user: 0 }
    const wrapper = await show([row(1, 4, { foundBy: found, rounds: 2 }), row(2, 1)], [])
    const block = wrapper.get('.finders')
    expect(block.text()).toContain('Solo 1 de los 2 pull requests de coder en total tiene este dato.')
    expect(block.findAll('.rank li').map((l) => l.text().replace(/\s+/g, ' '))).toContain('Revisión3 75 %')
    expect(block.get('.rounds').text().replace(/\s+/g, ' ')).toBe('2,0 rondas de revisión de media, sobre 1 pull request.')
  })

  it('does not deny serious defects left out of the share, nor count zero of them', async () => {
    const none = { qa: 0, review: 0, designer: 0, ci: 0, user: 0 }
    const wrapper = await show([row(1, 2, { foundBy: { ...none, qa: 1 } }), row(2, 0, { foundBy: none })], [])
    expect(wrapper.get('.finders').text()).toContain('Ningún defecto grave en los pull requests que entran en el reparto.')
    unmount()
    const onlyRounds = await show([row(1, 2, { rounds: 2 })], [])
    expect(onlyRounds.get('.finders').text()).toContain('Ningún pull request de coder en total dice quién encontró')
  })

  it('says there is no data, never a zero', async () => {
    const wrapper = await show([row(1, 2)], [])
    expect(wrapper.get('.finders').text()).toContain('Todavía no hay datos.')
    expect(wrapper.find('.finders .rank').exists()).toBe(false)
  })

  it('lists the candidates and, apart, the hint of a batch that got worse', async () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => row(i + 1, 1)),
      ...Array.from({ length: 20 }, (_, i) => row(12 + i, 2)),
    ]
    const lessons = [lesson('Lección vieja', day(11)), ...Array.from({ length: 16 }, (_, i) => lesson(`Relleno ${i}`, null))]
    const wrapper = await show(rows, lessons)
    const pending = wrapper.get('.pending')
    expect(pending.text()).toContain('Lecciones para retirar o fusionar')
    expect(pending.text()).toContain('20 pull requests sin repetirse.')
    expect(pending.get('.hint').text()).toContain('pasaron de 1,0 a 2,0')
    expect(wrapper.get('.learnings').text()).toContain('Candidata a retirar o fusionar')
    expect(wrapper.get('.slotnote').text()).toContain('Cerca del tope: se sugiere podar.')

    await pending.get('.hint-go a').trigger('click')
    expect(document.activeElement?.textContent).toContain('1,0 en los 10 anteriores, 2,0 en los 10 siguientes')
  })

  it('keeps the other sections when the learnings fail', async () => {
    const wrapper = await show([row(1, 1, { rounds: 1 })], [], { learningsFail: true })
    expect(wrapper.get('.learnings').text()).toContain('No se han podido leer las lecciones ni las rutas.')
    expect(wrapper.get('.finders').text()).toContain('rondas de revisión')
  })
})
