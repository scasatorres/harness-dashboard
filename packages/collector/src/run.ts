import { collect, type CollectResult } from './collect'
import type { Config } from './config'
import { writeDigest } from './digest'

export async function collectAndDigest(config: Config, periodic = false): Promise<CollectResult> {
  const result = await collect(config)
  // The digest is a convenience: a read-only vault must not stop the dashboard.
  await writeDigest(config, periodic).catch(() => console.warn('No se ha podido escribir el resumen en el vault.'))
  return result
}
