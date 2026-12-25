// Writes the deployment in Vercel's Build Output API format: the built web as
// static files and the whole Express app, bundled, as one function.
// Usage: node scripts/vercel-build.mjs [web dist] [output folder]
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { securityHeaders } from '../apps/api/src/http/security.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const web = resolve(process.argv[2] ?? join(root, 'apps/web/dist'))
const out = resolve(process.argv[3] ?? join(root, '.vercel/output'))
const func = join(out, 'functions/server.func')

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await cp(web, join(out, 'static'), { recursive: true })

// The same layout as the repository, for the files read next to the code.
await build({
  entryPoints: [join(root, 'apps/api/src/vercel.ts')],
  outfile: join(func, 'apps/api/src/index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['pg-native'],
  // CommonJS dependencies need `require`.
  banner: { js: "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)" },
  logLevel: 'warning',
})
// data/db.ts looks two folders up from itself; bundled, that is apps/, not apps/api/.
await cp(join(root, 'apps/api/migrations'), join(func, 'apps/migrations'), { recursive: true })
await cp(join(root, 'config.json'), join(func, 'config.json'))

const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2))
await json(join(func, '.vc-config.json'), {
  runtime: 'nodejs24.x',
  handler: 'apps/api/src/index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
})
await json(join(out, 'config.json'), {
  version: 3,
  routes: [
    { src: '/(.*)', headers: securityHeaders(await readFile(join(web, 'index.html'), 'utf8')), continue: true },
    // The function is reached through /api only, the path the firewall limits: its own
    // address would call it without that limit. With a static destination, so that routing
    // ends here and does not go on to the function.
    { src: '^/server/?$', dest: '/index.html', status: 404 },
    { src: '^/api(/.*)?$', dest: '/server' },
    // Said out loud: on Vercel a bare "/" reached the function instead of the static page.
    { src: '^/$', dest: '/index.html' },
    { handle: 'filesystem' },
    // Client-side routes of the single page app.
    { src: '/(.*)', dest: '/index.html' },
  ],
})
