import { collect, type CollectResult } from './collect'
import type { Config } from './config'
import { writeDigest } from './digest'
import { withLock } from './lock'

// Longer than a normal collection, shorter than the panel's interval.
const WAIT_MS = 45_000

/** Two collectors never run at once; throws LockedError if the other one does not finish. */
export async function collectAndDigest(config: Config, periodic = false, waitMs = WAIT_MS): Promise<CollectResult> {
  return withLock(
    config.dataDir,
    'collect',
    async () => {
      const result = await collect(config)
      // The digest is a convenience: a read-only vault must not stop the dashboard.
      await writeDigest(config, periodic).catch(() => console.warn('No se ha podido escribir el resumen en el vault.'))
      return result
    },
    waitMs,
  )
}
