import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const PORT = 4398
// An empty throwaway home: the tests never read the real logs, data or vault.
// Workers load this file again and reuse the folder through the environment.
const home = (process.env.HD_E2E_HOME ??= mkdtempSync(join(tmpdir(), 'hd-e2e-')))

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: !!process.env.CI,
  use: { baseURL: `http://127.0.0.1:${PORT}`, locale: 'es-ES' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm start',
    url: `http://127.0.0.1:${PORT}/api/meta`,
    reuseExistingServer: false,
    env: {
      HOME: home,
      HARNESS_DASHBOARD_CLAUDE_DIR: join(home, '.claude'),
      HARNESS_DASHBOARD_DATA_DIR: join(home, 'data'),
      HARNESS_DASHBOARD_VAULT_DIR: '',
      HARNESS_DASHBOARD_DIGEST: 'off',
      HARNESS_DASHBOARD_PORT: String(PORT),
      HARNESS_DASHBOARD_NO_OPEN: '1',
    },
  },
})
