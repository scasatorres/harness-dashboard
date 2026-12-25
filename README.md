# harness-dashboard

**English** | [Español](README.es.md)

A read-only dashboard for your Claude Code usage: how much of your account quota is left, what each agent and model would cost at API list price, which skills you actually use, and what happened in each session.

Claude Code writes raw logs and deletes old ones (after 30 days by default). This app turns them into small summaries that stay, without keeping your messages or code. It runs on your machine, and can optionally be deployed as a private cloud copy to read from your phone.

**At a glance:** TypeScript end to end (Vue 3 + Express 5 + Postgres), layered API, Google sign-in, Terraform, tests at four levels and CI/CD with GitHub Actions.

The interface is in Spanish.

## Screenshots

All data shown is invented.

![Overview: quota windows, key figures and daily cost by model](docs/screenshots/overview-light.png)

![Agents: cost ranking and token detail, dark theme](docs/screenshots/agents-dark.png)

![Sessions: list and detail with agents, skills and report](docs/screenshots/sessions-light.png)

<img src="docs/screenshots/overview-mobile-dark.png" alt="Overview on a 375 px phone, dark theme" width="300">

Five screens (Overview, Agents, Skills, Quality and Sessions), in light and dark, down to 375 px wide.

The Quality screen follows the `coder` and `qa` agents: their status, serious defects per pull request and whether they are improving, the share of pull requests without serious defects and the figures per project, who finds `coder`'s serious defects and how many review rounds they take, and what has been learned (the lessons of `coder` and `qa`, with how many of the 20 active places they take, and the routes of the router, with suggestions to retire or merge lessons and the serious defects per pull request before and after each batch of them), and what building (`coder`) costs against checking (`qa` and `pr-reviewer`). The lessons and routes come from the notes of the harness: they follow the project filter, not the period. The spend leaves out `designer`, the main session and Codex. The defect figures need the table written by the Claude Code harness (see [Where the data lives](#where-the-data-lives)); the screen also lists the pull requests worked on by `coder` that are missing from it. The cloud copy shows it too.

## What it shows technically

| Area | What is in the repository |
| --- | --- |
| Stack | Node 22.12+, TypeScript, npm workspaces; Vue 3, Vite, Tailwind, ECharts; Express 5; Postgres; Docker |
| Layered API | HTTP (routes, controllers, middleware) → services → data. A [test](apps/api/test/unit/layers.test.ts) checks the imports of routes, controllers, services and data |
| Auth | Google ID token verified on the server, a single allowed account, HMAC-signed `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`), same-origin check on sign-in and sign-out, Content Security Policy. Uploads use a separate bearer token compared in constant time |
| Privacy of synced data | What leaves the machine is built [field by field](packages/collector/src/cloud-summary.ts), and the server rejects unknown fields |
| Infrastructure as code | [Terraform](infra/) for Vercel and Neon; the session secret and the database URL go from ephemeral values to write-only Vercel variables. The state still holds secrets and is kept outside the repository |
| Tests | Unit, integration and system tests with Vitest (web components included), browser tests with Playwright |
| CI/CD | [GitHub Actions](.github/workflows/ci.yml): type checking, tests against a real Postgres, browser tests, Terraform validation, a smoke test of the Docker image and, on `main`, deployment to Vercel when the repository is configured for it. Actions are pinned by commit |

## Architecture

```mermaid
flowchart LR
  logs["Claude Code logs<br/>~/.claude"] --> collector
  collector --> files["Summaries<br/>local files"]
  files --> local["Express API<br/>127.0.0.1"]
  local --> web["Vue web app"]
  files -- "sync: allowlisted fields, HTTPS" --> cloud["Same Express API<br/>cloud mode"]
  cloud <--> db[("Postgres")]
  cloud --> web2["Vue web app<br/>Google sign-in"]
```

| Folder | Content |
| --- | --- |
| `apps/api` | Express app: local and cloud modes, SQL migrations, Vercel adapter |
| `apps/web` | Vue web app |
| `packages/collector` | Reads the logs, writes the summaries, syncs, installs the service |
| `packages/shared` | Types, aggregation and pricing used by both sides |
| `infra` | Terraform modules |
| `e2e` | Browser tests |

## Key design decisions

- **Keep summaries, not logs.** Figures survive when Claude Code deletes a log, and no messages, code or tool results are copied into them.
- **Allowlist for what is uploaded.** Anything not named in the code stays on your machine, so a new field in a summary does not leak by default.
- **Local by default.** The local panel listens on `127.0.0.1`, rejects other host names (against DNS rebinding) and uses no network. Cloud mode needs `HARNESS_DASHBOARD_DATABASE_URL`; a generic `DATABASE_URL` in your terminal does not switch it on.
- **No server-side sessions.** The signed cookie says who and until when. The trade-off: revoking every session means changing the secret.
- **Sync that is safe to repeat.** Only what changed is sent, the server upserts and never deletes (except the defect log and the learnings, which are replaced as a whole), and a failed delivery is retried next time.
- **Not tied to one host.** The core is Express and Postgres; Vercel is one [adapter](apps/api/src/vercel.ts), and the Docker image runs elsewhere.
- **Honest figures.** A model without a known price is shown as "no price", never as zero, and the equivalent cost is labelled as list price, not as what you paid.

## Requirements

- Node 22.12 or later.
- `jq`, to capture the quota.

## Installation

```sh
npm ci
npm run setup   # once: captures the quota from the status line
npm start       # builds the web app, collects the data and opens http://127.0.0.1:4319
```

`npm run setup` changes `statusLine` in `~/.claude/settings.json`: it saves a copy first (`settings.json.harness-dashboard-*.bak`), runs your previous command unchanged and, if you had none, installs a minimal one. Running it again has no effect; an older version of the capture is updated. To remove it, restore `statusLine` from the copy.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Builds the web app (a few seconds, every time), collects, serves it with the API, opens the browser and collects again every 60 s |
| `npm run build` | Only builds the web app into `apps/web/dist` |
| `npm run dev:web` | Web app with hot reload; needs `npm start` in another terminal for the API |
| `npm run collect` | Collects once. With `-- --verbose`, lists file and number of the unreadable lines |
| `npm run db:release` | With the owner connection in `MIGRATION_DATABASE_URL`, applies the migrations and prepares the database role of the API; before publishing |
| `npm run deploy` | Publishes the current folder to Vercel; see «Publicar desde la consola» in `docs/puesta-en-marcha.md` |
| `npm run sync` | Collects and sends the cloud copy what has changed. With `-- --all`, sends everything again |
| `npm run service:install` | On macOS, sends every 15 minutes with `launchd`; `service:uninstall` removes it |
| `npm run setup` | Installs the quota capture |
| `npm test` | Unit, integration and system tests. Cloud ones use an in-process Postgres or, with `TEST_DATABASE_URL`, a real one. `test:api:unit`, `test:api:integration` and `test:api:system` run one level of the API |
| `npm run test:e2e` | Browser tests, with an empty temporary home folder. The first time: `npx playwright install chromium` |
| `npm run typecheck` | Type checking |

## Cloud copy

The same application can be served with a Postgres database and receive the data from your machine. With `HARNESS_DASHBOARD_DATABASE_URL` set, `npm start` runs in cloud mode; without it, the local panel, which uses no network. A `DATABASE_URL` in your terminal does not count.

Reading the figures requires signing in with Google, and only one address gets in. To deploy your own on Vercel and Neon with Terraform, follow [`docs/puesta-en-marcha.md`](docs/puesta-en-marcha.md) (written in Spanish); the Docker image works anywhere else.

On Vercel and Neon the API connects as `harness_app`, a database role that reads, inserts and updates rows but cannot change tables. Migrations run with the owner connection (`npm run db:release`), by the wizard and by CI before publishing; see «Roles de la base de datos» in the guide.

The Vercel firewall limits each IP to 100 requests per minute to `/api` and answers 429 to the rest; the static web does not count. The rule lives in [Terraform](infra/modules/app/main.tf): it is applied by running the deploy wizard, not by CI.

### What leaves your machine

Figures per session, project, agent, model and skill names, dates, session titles, PR links, the skill catalogue, the quota readings and the defect log (date, project, PR link, numbers of defects, who found the serious ones of `coder`, review rounds, whether the row was reconstructed and how many rows cannot be read) and the learnings (the text of the lessons and routes, their scope, result, times, project names, dates and state, and how many rows or notes cannot be read). Never reports, messages, code, paths, or message or log identifiers; the identifier of each session is sent, to avoid duplicating it. Titles come from the conversation, and lessons and routes are free text: they may mention what you talked about.

### Server

```sh
docker build -t harness-dashboard .
docker run -p 4319:4319 --env-file <file-outside-the-repository> harness-dashboard
```

| Variable | Use |
| --- | --- |
| `HARNESS_DASHBOARD_DATABASE_URL` | Postgres connection. Tables are created and updated on start (`apps/api/migrations/`) when its role can; otherwise run `npm run db:release` first |
| `HARNESS_DASHBOARD_INGEST_TOKEN` | Upload token, 32 characters or more (`openssl rand -hex 32`) |
| `GOOGLE_CLIENT_ID` | Google OAuth web client |
| `ALLOWED_EMAIL` | The only Google account that can sign in |
| `HARNESS_DASHBOARD_SESSION_SECRET` | Signs the session cookie; 32 characters or more (`openssl rand -hex 32`). Changing it closes every session |
| `HARNESS_DASHBOARD_TZ` | Time zone of your machine, such as `Europe/Madrid`. Without it, days are counted in the server's and period totals may differ |
| `PORT` | Port; by default, `HARNESS_DASHBOARD_PORT` or `4319` |

Without the three sign-in variables (`GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` and the session secret) the server does not start. It needs HTTPS in front (the cookie is `Secure`). A session lasts 7 days and is not stored on the server: signing out deletes the browser's cookie; to revoke all of them, change the secret.

### Sending from your machine

```sh
mkdir -p ~/.config/harness-dashboard
(umask 077; cat > ~/.config/harness-dashboard/ingest-token)   # paste the token, Enter and Ctrl-D
HARNESS_DASHBOARD_SYNC_URL=https://your-panel.example.com npm run sync
```

| Variable | Use |
| --- | --- |
| `HARNESS_DASHBOARD_SYNC_URL` | Address of the copy. Only `https://`; `http://` just on `localhost` |
| `HARNESS_DASHBOARD_INGEST_TOKEN` | The token. If missing, it is read from the file |
| `HARNESS_DASHBOARD_INGEST_TOKEN_FILE` | By default `~/.config/harness-dashboard/ingest-token`; rejected if other users can read it (`chmod 600`) |

`npm run sync` and `service:install` also read a `.env` file at the root, if there is one; the other commands do not. Git and Docker ignore `.env` and `.env.*`: put no secrets in any other file of the repository. If you keep the token in `.env`, give it `chmod 600`.

What was sent is remembered in `sync-state.json`, in the data folder: with no changes nothing is sent, and what does not arrive is sent next time. The server never deletes, except that the defect log and the learnings are replaced as a whole on each change; to rebuild the copy, `npm run sync -- --all`. Update the server first and your machine afterwards: the server rejects fields it does not know.

### Sending automatically (macOS)

To send every 15 minutes with `launchd`, run `npm run service:install`. To have the service update itself, install it from a copy of its own in the data folder, not from the folder where you develop. From your clone:

```sh
git clone "$(git remote get-url origin)" ~/.local/share/harness-dashboard/app
cd ~/.local/share/harness-dashboard/app
npm ci
HARNESS_DASHBOARD_SYNC_URL=https://your-panel.example.com npm run service:install
```

**Whatever is merged into `main` then runs on your Mac without anyone launching it, dependencies included.** Before each delivery the copy compares itself with `main` of its `origin`, which must be a public repository on GitHub: the check uses no token. When there is a new commit and its `deploy` job has succeeded, the new version is cloned aside, installed with `npm ci` and swapped in; only the `.env` file is carried over, so do not edit anything else there. Without that success (pending, failed or skipped, as in a fork with no deployment configured) it does not update. If something fails, it sends with the previous version and says why in `service.log`. With `HARNESS_DASHBOARD_DATA_DIR`, the copy is `app` inside that folder. The `launchd` agent itself is not rewritten: run `service:install` again if a version says so.

## Where the data lives

None of your data is stored in the repository. Two collections never run at once: the second one waits (lock `collect.lock` in the data folder).

| Data | Location |
| --- | --- |
| Session summaries, catalogue and quota readings | `~/.local/share/harness-dashboard/` (your user only) |
| Original logs (read only) | `~/.claude/projects/` |
| Log of defects per pull request (read only) | `<vault>/Aprendizajes/Agentes/Defectos.md` or, without a vault, `~/.config/claude-harness/agentes/Defectos.md` |
| Lessons of `coder` and `qa` (read only) | `<vault>/Aprendizajes/Agentes/coder.md` and `qa.md` or, without a vault, `~/.config/claude-harness/agentes/` |
| Routes of the router (read only) | `<vault>/Aprendizajes/Enrutado.md` or, without a vault, `~/.config/claude-harness/Enrutado.md` |
| Session reports (read only) | `<vault>/Proyectos/claude-harness/Informes/` |
| Usage digest (written by the collector) | `<vault>/Proyectos/harness-dashboard/Resumen de uso.md` |

The vault is an optional folder of Markdown notes. Summaries keep figures, names, dates, session titles and PR links; never messages, code or tool results. If Claude Code deletes a log, its summary is kept; since it deletes old logs (30 days by default), start the panel or run `npm run collect` before that.

The vault note has no titles, report texts, paths or links, only project, agent, model and skill names, dates and figures. It is written when its data changes: on every `npm start` or `npm run collect` and, with the panel open, at most once a day. No git command is run; bear in mind that your vault may sync with a remote.

## Configuration

| Variable | Default |
| --- | --- |
| `HARNESS_DASHBOARD_CLAUDE_DIR` | `CLAUDE_CONFIG_DIR` or `~/.claude` |
| `HARNESS_DASHBOARD_DATA_DIR` | `~/.local/share/harness-dashboard` |
| `HARNESS_DASHBOARD_VAULT_DIR` | The `Vault` line of the `claude-harness` block of `CLAUDE.md` |
| `HARNESS_DASHBOARD_DIGEST` | `off` disables the note; a path redirects it |
| `HARNESS_DASHBOARD_PORT` | `4319` |
| `HARNESS_DASHBOARD_NO_OPEN` | With any value, the browser is not opened |

Mandatory skills, and the number of defects at which an agent counts as stable (`stableDefectsPerPr`), are declared in `config.json`. Prices, with their date, are in `packages/shared/src/pricing.ts`; a model without a price is shown as «sin precio».

## Calculation rules

- Each message counts once (`message.id`), as does each use of a skill. In a forked session, what was copied belongs to the original: it is recognised by the session identifier of the line and, failing that, by the file's creation date.
- A skill's status only looks at real sessions, not tests.
- Sessions in temporary or scratch folders are «Pruebas» (tests) and hidden by default.
- A deleted worktree called `<repo>-<something>`, next to `<repo>` and on a branch other than `main` or `master`, is grouped with `<repo>`.
- Skills preloaded by an agent do not count as use.
- `general-purpose` is shown as «Agente genérico» (generic agent), broken down by the skill it was launched with (`attributionSkill` in its log).
- Unassigned cost: what Claude Code's `cost-state` counts for a session and is not in its messages (differences of 0.0001 US$ or more). It counts in the totals, does not appear in rankings, chart or tables (a line says how much it is), is not shared among agents, percentages are computed without it, and it is dated at the session's last activity, because `cost-state` has no date. Its tokens come from the difference per model. It is not computed for sessions that copy messages from another (forks).

## Licence

[MIT](LICENSE). Changes of each version are in [`CHANGELOG.md`](CHANGELOG.md) (in Spanish).
