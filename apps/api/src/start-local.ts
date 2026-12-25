import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LockedError, collectAndDigest, loadConfig } from '@harness-dashboard/collector'
import { fileStore } from './data/file-store'
import { createApp } from './http/app'

const RECOLLECT_MS = 60_000
const config = loadConfig()
const port = Number(process.env.HARNESS_DASHBOARD_PORT) || 4319
const webDir = fileURLToPath(new URL('../../web/dist', import.meta.url))
let collectedAt: string | null = null

async function run(periodic: boolean): Promise<void> {
  try {
    await collectAndDigest(config, periodic)
    collectedAt = new Date().toISOString()
  } catch (error) {
    // Another process is collecting the same data: it will be there next time.
    if (!(error instanceof LockedError)) console.error('Error al recoger los datos:', (error as Error).message)
  }
  setTimeout(() => void run(true), RECOLLECT_MS)
}

await run(false)

const app = createApp({
  store: fileStore(config.dataDir),
  vaultDir: config.vaultDir,
  mandatorySkills: config.mandatorySkills,
  stableDefectsPerPr: config.stableDefectsPerPr,
  webDir,
  collectedAt: () => collectedAt,
})

app.listen(port, '127.0.0.1', (error?: Error) => {
  if (error) {
    console.error(`No se puede usar el puerto ${port}: ${error.message}`)
    process.exit(1)
  }
  const url = `http://127.0.0.1:${port}`
  console.log(`harness-dashboard en ${url}`)
  if (!existsSync(`${webDir}/index.html`)) {
    console.log('La interfaz web no está construida: solo responde la API (/api).')
  } else if (!process.env.HARNESS_DASHBOARD_NO_OPEN) {
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
    spawn(opener, [url], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref()
  }
})
