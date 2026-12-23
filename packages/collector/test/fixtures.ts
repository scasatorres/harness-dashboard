import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadConfig } from '../src/config'

// Everything here is invented.
export const DECOY = 'SENUELO-texto-privado'

export async function tempHome() {
  const home = await mkdtemp(join(tmpdir(), 'hd-test-'))
  const vault = join(home, 'vault')
  const put = async (path: string, content: string) => {
    const full = join(home, path)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
    return full
  }
  await put('.claude/CLAUDE.md', `<!-- claude-harness:start -->\n- Vault: \`${vault}\`\n<!-- claude-harness:end -->\n`)
  return {
    home,
    vault,
    put,
    config: () => loadConfig({ HOME: home }),
    cleanup: () => rm(home, { recursive: true, force: true }),
  }
}

export const at = (day: string, time = '10:00:00') => new Date(`${day}T${time}`).toISOString()

export const user = (day: string, content: unknown, extra: object = {}) => ({
  type: 'user',
  timestamp: at(day),
  cwd: '/home/nobody/demo',
  gitBranch: 'main',
  message: { role: 'user', content },
  ...extra,
})

export const assistant = (
  day: string,
  id: string,
  { model = 'claude-sonnet-5-6', content = [] as unknown[], usage = {} as object, extra = {} as object } = {},
) => ({
  type: 'assistant',
  timestamp: at(day, '10:05:00'),
  cwd: '/home/nobody/demo',
  message: {
    id,
    model,
    content,
    usage: { input_tokens: 1000, output_tokens: 100, ...usage },
  },
  ...extra,
})

export const toolUse = (name: string, input: object) => ({ type: 'tool_use', name, input })

export const jsonl = (...lines: unknown[]) =>
  lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n'
