import type { CloudStore } from '../data/store'
import { parseIngest } from './ingest-schema'

/** Saves a body that is valid as a whole, or says where it is wrong and saves nothing. */
export function createIngest(store: Pick<CloudStore, 'ingest'>) {
  return async (body: unknown): Promise<{ ok: true } | { invalid: string }> => {
    const parsed = parseIngest(body)
    if ('invalid' in parsed) return parsed
    await store.ingest(parsed.payload)
    return { ok: true }
  }
}

export type Ingest = ReturnType<typeof createIngest>
