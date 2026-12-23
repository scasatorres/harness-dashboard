// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SyncNote from '../src/components/SyncNote.vue'

const text = (syncedAt: string | null | undefined) => mount(SyncNote, { props: { syncedAt } }).text()

describe('sync note', () => {
  it('shows nothing on the local panel', () => {
    expect(text(undefined)).toBe('')
  })
  it('says when data was last received', () => {
    expect(text(null)).toBe('Última sincronización: todavía ninguna.')
    expect(text(new Date().toISOString())).toMatch(/^Última sincronización: .*\d\d:\d\d/)
  })
})
