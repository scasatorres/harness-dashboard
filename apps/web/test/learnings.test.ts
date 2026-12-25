// @vitest-environment happy-dom
import { buildAgents, buildDefects, buildLearnings, noLearnings, type Learnings, type Lesson } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_FILTERS, filters } from '../src/composables/filters'
import { META } from '../src/composables/meta'
import { session } from '../src/composables/session'
import QualityView from '../src/views/QualityView.vue'

// Everything here is invented.
const lesson = (text: string, extra: Partial<Lesson> = {}): Lesson => ({
  text,
  scope: 'general',
  times: 1,
  projects: ['demo'],
  added: null,
  repeated: null,
  state: 'activa',
  ...extra,
})

const notes = (coder: Lesson[] = [], extra: Partial<Learnings> = {}): Learnings => ({
  ...noLearnings(),
  coder: { rows: coder, skippedRows: 0, unreadable: false },
  ...extra,
})

let unmount = () => {}
async function show(learnings: Learnings, fail = (_url: string): boolean => false) {
  Object.assign(filters, DEFAULT_FILTERS)
  vi.stubGlobal('fetch', async (url: string) => {
    if (fail(url)) return new Response('', { status: 500 })
    if (url.startsWith('/api/agents')) return Response.json(buildAgents([], { ...filters }))
    if (url.startsWith('/api/learnings')) return Response.json(buildLearnings(learnings, { ...filters }))
    return Response.json(buildDefects({ rows: [], skippedRows: 0 }, [], { ...filters }, 0.5))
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

const text = (s: string) => s.replace(/\s+/g, ' ').trim()

describe('learnings on the quality screen', () => {
  it('counts active and reinforced lessons against the cap and lists them by date added', async () => {
    const wrapper = await show(
      notes([
        lesson('Vieja', { added: '2020-01-01' }),
        lesson('Sin fecha', { state: 'reforzada' }),
        lesson('Nueva', { added: '2020-02-01' }),
        lesson('Fuera', { state: 'retirada' }),
      ]),
    )
    const coder = wrapper.get('[aria-labelledby=lessons-coder]')
    expect(coder.get('.slotnote').text()).toBe('3 activas de 20. Desde 17 se sugiere podar.')
    expect(coder.findAll('.batch').map((b) => text(b.text()))).toEqual([
      'Añadidas el 1 feb 2020 (1)',
      'Añadidas el 1 ene 2020 (1)',
      'Sin fecha de alta (1)',
    ])
    expect(text(coder.get('.rest summary').text())).toBe('Retiradas de coder (1)')
    expect(text(wrapper.get('.learnings').text())).toContain('el periodo no se aplica')
  })

  it('keeps the count of all the projects under a project filter', async () => {
    const wrapper = await show(notes([lesson('A'), lesson('B', { projects: ['otro'] })]))
    filters.project = 'demo'
    await flushPromises()
    const coder = wrapper.get('[aria-labelledby=lessons-coder]')
    expect(coder.findAll('.lesson')).toHaveLength(1)
    expect(coder.get('.slotnote').text()).toBe('2 activas de 20. Desde 17 se sugiere podar.')
  })

  it('lists as pending the active lessons that repeated and the confirmed routes, and opens them', async () => {
    const route = { situation: 'Falla la CI', route: 'coder', result: 'bien', times: 3, projects: ['demo'] }
    const wrapper = await show(
      notes([lesson('Igual', { repeated: '2020-01-01' }), lesson('Igual', { repeated: '2020-01-02' }), lesson('Hecha', { repeated: '2020-01-01', state: 'reforzada' })], {
        routes: {
          rows: [{ ...route, state: 'confirmado' }, { ...route, situation: 'Otra', state: 'norma' }],
          skippedRows: 0,
          unreadable: false,
        },
      }),
    )
    const pending = wrapper.get('.pending')
    expect(pending.findAll('.pend > summary .num').map((n) => n.text())).toEqual(['2', '1'])
    expect(pending.text()).not.toContain('Hecha')
    expect(pending.text()).not.toContain('Otra')

    await pending.get('a[href="#lesson-coder-1"]').trigger('click')
    const target = wrapper.get<HTMLDetailsElement>('#lesson-coder-1')
    expect(target.element.open).toBe(true)
    expect(document.activeElement).toBe(target.get('summary').element)
    await pending.get('a[href="#routes-confirmado"]').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('#routes-confirmado summary').element)
  })

  it('warns of unreadable notes and rows, and does not claim that nothing is pending', async () => {
    const wrapper = await show(
      notes([], {
        coder: { rows: [lesson('Uno')], skippedRows: 2, unreadable: true },
        qa: { rows: null, skippedRows: 0, unreadable: true },
      }),
    )
    const block = text(wrapper.get('.learnings').text())
    expect(block).toContain('La nota coder.md no se puede leer: se muestra lo último leído.')
    expect(block).toContain('La nota qa.md no se puede leer.')
    expect(block.match(/qa\.md no se puede leer/g)).toHaveLength(1)
    expect(block).toContain('2 filas de las notas de aprendizajes no se pueden leer')
    expect(wrapper.get('[aria-labelledby=lessons-qa]').text()).not.toContain('activas de')
    expect(wrapper.get('.pending').text()).toContain('Puede faltar algo')
    expect(wrapper.get('.pending').text()).not.toContain('Nada pendiente')
  })

  it('announces a routes note never read only once', async () => {
    const wrapper = await show(notes([lesson('Uno')], { routes: { rows: null, skippedRows: 0, unreadable: true } }))
    const block = text(wrapper.get('.learnings').text())
    expect(block.match(/Enrutado\.md no se puede leer/g)).toHaveLength(1)
    expect(block).not.toContain('no aparece')
  })

  it('says in the cloud copy that routes arrive with the next delivery', async () => {
    session.clientId = 'invented'
    const wrapper = await show(notes([lesson('Uno')]))
    expect(text(wrapper.get('.learnings').text())).toContain(
      'Todavía no hay rutas anotadas.Aparecen cuando Claude apunta qué camino tomó ante una situación y cómo salió.Llega a esta copia con el siguiente envío desde tu Mac.',
    )
    session.clientId = ''
  })

  it('says there are no notes', async () => {
    const wrapper = await show(notes())
    expect(wrapper.get('.learnings .empty').text()).toContain('Todavía no hay notas de aprendizajes.')
  })

  it('keeps the other sections when the learnings fail, and the focus on a retry that works', async () => {
    let failing = true
    const wrapper = await show(notes([lesson('Uno')]), (url) => failing && url.startsWith('/api/learnings'))
    expect(wrapper.find('.states').exists()).toBe(true)
    expect(wrapper.find('.spend').exists()).toBe(true)
    expect(wrapper.get('.pending [role=alert]').text()).toContain('las lecciones y las rutas')
    const retry = wrapper.get<HTMLButtonElement>('.learnings [role=alert] button')
    failing = false
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.learnings').element)
  })
})
