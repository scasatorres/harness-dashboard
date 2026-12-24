import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** The repository folder. */
export const root = fileURLToPath(new URL('../../../../', import.meta.url))

const children: ChildProcess[] = []

/** Runs a TypeScript script of the repository until it ends or `killChildren`. */
export function run(script: string, env: NodeJS.ProcessEnv, args: string[] = [], nodeArgs: string[] = []) {
  const child = spawn(process.execPath, ['--import', 'tsx', ...nodeArgs, script, ...args], { cwd: root, env })
  children.push(child)
  let output = ''
  child.stdout!.on('data', (c) => (output += c))
  child.stderr!.on('data', (c) => (output += c))
  const exit = new Promise<{ code: number | null; output: string }>((done) =>
    child.on('close', (code) => done({ code, output })),
  )
  return { child, exit, text: () => output }
}

export async function killChildren() {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((done) => child.once('exit', done))
      child.kill('SIGKILL')
      await exited
    }
  }
}
