// The deployed app for browser tests: in-process Postgres and a fake Google verifier.
// The credential is the name of the invented account. Nothing leaves this machine.
import { fileURLToPath } from 'node:url'
import { testDatabase, summary } from './cloud-fixtures'
import { createApp } from '../src/http/app'
import { createLogin } from '../src/http/auth'
import { pgStore } from '../src/data/pg-store'

const clientId = 'invented.apps.googleusercontent.com'
const accounts: Record<string, string> = { allowed: 'ana.pruebas@example.com', other: 'lucia.pruebas@example.com' }
const store = pgStore(await testDatabase())
await store.ingest({
  catalog: { skills: ['alpha'], preloadedBy: {} },
  sessions: [summary('cloud-1', 0, { project: 'proyecto-secreto' })],
  quota: [],
})
const login = createLogin({
  clientId,
  allowedEmail: accounts.allowed!,
  secret: 'invented-session-secret-'.repeat(2),
  verify: async (token) => {
    if (!accounts[token]) throw new Error('Invalid token')
    return { iss: 'https://accounts.google.com', aud: clientId, exp: Date.now() / 1000 + 600, email: accounts[token], email_verified: true }
  },
})
createApp({
  store,
  cloud: { store, ingestToken: 'x'.repeat(40), login },
  vaultDir: null,
  mandatorySkills: [],
  webDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
}).listen(Number(process.argv[2]), '127.0.0.1')
