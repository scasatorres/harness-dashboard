import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import {
  LONG_PROMPT_TOKENS,
  type CostState,
  localDay,
  type PullRequest,
  type SessionPart,
  type SkillEvent,
  type UsageBucket,
} from '@harness-dashboard/shared'

export interface ParsedFile {
  part: Omit<SessionPart, 'size' | 'mtimeMs' | 'agent'>
  cwd: string | null
  gitBranch: string | null
  agent: string | null
  /** Numbers of the unreadable lines, never their content. */
  badLines: number[]
}

type Trace = 'tool' | 'command' | 'read'

interface Invocation {
  name: string
  day: string
  trace: Trace
  turn: number
  /** Stable across copies of the log; null if the line carries no id. */
  id: string | null
}

const SAFE_NAME = /^[\w.:-]{1,80}$/
const count = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** Resolves a skill written without its plugin prefix, when unambiguous. */
function canonical(name: string, catalog: Set<string>): string {
  if (catalog.has(name)) return name
  const matches = [...catalog].filter((s) => s.endsWith(`:${name}`))
  return matches.length === 1 ? matches[0]! : name
}

function skillFromPath(path: string): string | null {
  const match = /\/([^/]+)\/SKILL\.md$/.exec(path)
  if (!match) return null
  const plugin = /\/plugins\/cache\/[^/]+\/([^/]+)\//.exec(path)?.[1]
  return plugin ? `${plugin}:${match[1]}` : match[1]!
}

/** Model ids and numbers only. */
function parseCostState(entry: any): CostState | null {
  if (typeof entry.totalCostUSD !== 'number' || !entry.modelUsage || typeof entry.modelUsage !== 'object') return null
  const models: CostState['models'] = {}
  for (const [model, u] of Object.entries<any>(entry.modelUsage)) {
    if (!/^[\w.:\[\]-]{1,80}$/.test(model)) continue
    const written = count(u?.cacheCreationInputTokens)
    const write1h = count(u?.cacheCreationEphemeral1hInputTokens)
    models[model] = {
      input: count(u?.inputTokens),
      cacheWrite5m: Math.max(0, written - write1h),
      cacheWrite1h: write1h,
      cacheRead: count(u?.cacheReadInputTokens),
      output: count(u?.outputTokens),
      costUsd: count(u?.costUSD),
    }
  }
  return { totalCostUsd: entry.totalCostUSD, models }
}

function userText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.some((c) => c?.type === 'tool_result')) return null
  return content.map((c) => (c?.type === 'text' ? c.text : '')).join('')
}

/**
 * Reads one log file. Only counts, names, dates, titles and PR links leave this
 * function: never message text, code or tool results.
 */
export async function parseLog(
  path: string,
  catalog: Set<string>,
  isOwnedElsewhere: (id: string) => boolean = () => false,
  /** True for a line copied from a session whose own log is being collected. */
  isCopiedFrom: (sessionId: string) => boolean = () => false,
): Promise<ParsedFile> {
  const buckets = new Map<string, UsageBucket>()
  const messages = new Map<string, { day: string; model: string; usage: any; copied: boolean }>()
  const invocations: Invocation[] = []
  const attributed = new Set<string>()
  const prs = new Map<string, PullRequest>()
  const badLines: number[] = []
  let aiTitle: string | null = null
  let customTitle: string | null = null
  let costState: CostState | null = null
  let firstAt: string | null = null
  let lastAt: string | null = null
  let cwd: string | null = null
  let gitBranch: string | null = null
  let agent: string | null = null
  let skill: string | null = null
  let replied = false
  let turn = 0
  let lineNumber = 0
  let pendingBad: number | null = null

  const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })
  for await (const line of lines) {
    lineNumber++
    if (!line.trim()) continue
    if (pendingBad !== null) badLines.push(pendingBad)
    pendingBad = null
    let entry: any
    try {
      entry = JSON.parse(line)
    } catch {
      pendingBad = lineNumber
      continue
    }
    if (typeof entry?.type !== 'string') {
      badLines.push(lineNumber)
      continue
    }

    const time = Date.parse(entry.timestamp)
    const day = Number.isNaN(time) ? null : localDay(new Date(time))
    if (day && (entry.type === 'user' || entry.type === 'assistant')) {
      const iso = new Date(time).toISOString()
      if (!firstAt || iso < firstAt) firstAt = iso
      if (!lastAt || iso > lastAt) lastAt = iso
    }
    const origin = str(entry.forkedFrom?.sessionId) ?? str(entry.sessionId)
    const copied = origin !== null && isCopiedFrom(origin)
    cwd ??= str(entry.cwd)
    gitBranch ??= str(entry.gitBranch)
    agent ??= str(entry.attributionAgent)
    if (str(entry.attributionSkill)) attributed.add(entry.attributionSkill)
    // The first reply says what the agent was launched with; skills it loads later do not count.
    if (!replied && entry.type === 'assistant') {
      replied = true
      // A name only, never free text.
      if (SAFE_NAME.test(str(entry.attributionSkill) ?? '')) skill = entry.attributionSkill
    }

    if (entry.type === 'ai-title') aiTitle = str(entry.aiTitle) ?? aiTitle
    else if (entry.type === 'cost-state') costState = parseCostState(entry) ?? costState
    else if (entry.type === 'custom-title') customTitle = str(entry.customTitle) ?? customTitle
    else if (entry.type === 'pr-link') {
      const url = str(entry.prUrl)
      if (url?.startsWith('https://') && typeof entry.prNumber === 'number') {
        prs.set(url, { number: entry.prNumber, url, repository: str(entry.prRepository) ?? '' })
      }
    } else if (entry.type === 'user' && !entry.isMeta) {
      const text = userText(entry.message?.content)
      if (text === null) continue
      turn++
      // Typed commands keep the slash; preloaded skills do not.
      const command = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/([\w.:-]+)<\/command-name>/.exec(
        text,
      )?.[1]
      if (command && day && !copied) {
        const id = str(entry.forkedFrom?.messageUuid) ?? str(entry.uuid)
        invocations.push({ name: command, day, trace: 'command', turn, id })
      }
    } else if (entry.type === 'assistant') {
      const message = entry.message
      if (!message || typeof message !== 'object') {
        badLines.push(lineNumber)
        continue
      }
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type !== 'tool_use' || !day || copied) continue
        const blockId = str(block.id)
        if (block.name === 'Skill' && SAFE_NAME.test(block.input?.skill ?? '')) {
          invocations.push({ name: block.input.skill, day, trace: 'tool', turn, id: blockId })
        } else if (block.name === 'Read') {
          const name = skillFromPath(String(block.input?.file_path ?? ''))
          if (name) invocations.push({ name, day, trace: 'read', turn, id: blockId })
        }
      }
      const id = str(message.id)
      if (message.usage && str(message.model) && message.model !== '<synthetic>') {
        if (!id || !day) badLines.push(lineNumber)
        // Repeated once per content block: the last copy wins.
        else messages.set(id, { day, model: message.model, usage: message.usage, copied })
      }
    }
  }
  // A last line that is still being written is not damage.
  if (pendingBad !== null && !(await endsWithoutNewline(path))) badLines.push(pendingBad)

  const messageIds: string[] = []
  for (const [id, { day, model, usage, copied }] of messages) {
    if (copied || isOwnedElsewhere(id)) continue
    messageIds.push(id)
    const input = count(usage.input_tokens)
    const cacheRead = count(usage.cache_read_input_tokens)
    const written = count(usage.cache_creation_input_tokens)
    const write1h = count(usage.cache_creation?.ephemeral_1h_input_tokens)
    const write5m = usage.cache_creation ? count(usage.cache_creation.ephemeral_5m_input_tokens) : written
    const flags = {
      longPrompt: input + cacheRead + write5m + write1h > LONG_PROMPT_TOKENS,
      usOnly: usage.inference_geo === 'us',
      fast: usage.speed === 'fast',
    }
    const key = [day, model, flags.longPrompt, flags.usOnly, flags.fast].join('|')
    let b = buckets.get(key)
    if (!b) {
      b = { day, model, ...flags, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, webSearches: 0 }
      buckets.set(key, b)
    }
    b.input += input
    b.cacheWrite5m += write5m
    b.cacheWrite1h += write1h
    b.cacheRead += cacheRead
    b.output += count(usage.output_tokens)
    b.webSearches += count(usage.server_tool_use?.web_search_requests)
  }

  const own = invocations.filter((i) => i.id === null || !isOwnedElsewhere(i.id))

  return {
    part: {
      skill: skill === null ? null : canonical(skill, catalog),
      firstAt,
      lastAt,
      usage: [...buckets.values()],
      skills: skillEvents(own, catalog, attributed),
      messageIds,
      invocationIds: [...new Set(own.flatMap((i) => i.id ?? []))],
      skippedLines: badLines.length,
      aiTitle,
      customTitle,
      prs: [...prs.values()],
      costState,
      foreignMessages: messageIds.length < messages.size,
    },
    cwd,
    gitBranch,
    agent,
    badLines,
  }
}

/** One invocation may leave several traces in the same turn: count it once. */
function skillEvents(invocations: Invocation[], catalog: Set<string>, attributed: Set<string>): SkillEvent[] {
  const turns = new Map<string, { name: string; day: string } & Record<Trace, number>>()
  for (const i of invocations) {
    const name = canonical(i.name, catalog)
    // Commands and file reads only count for known skills (/model is not one).
    if (i.trace === 'command' && !catalog.has(name) && !attributed.has(i.name)) continue
    if (i.trace === 'read' && !catalog.has(name)) continue
    const key = `${i.turn}|${name}`
    const entry = turns.get(key) ?? { name, day: i.day, tool: 0, command: 0, read: 0 }
    entry[i.trace]++
    turns.set(key, entry)
  }
  const events = new Map<string, SkillEvent>()
  for (const t of turns.values()) {
    const key = `${t.day}|${t.name}`
    const event = events.get(key) ?? { name: t.name, day: t.day, uses: 0 }
    // A skill file read in several pieces is still one use.
    event.uses += Math.max(t.tool, t.command, Math.min(t.read, 1))
    events.set(key, event)
  }
  return [...events.values()]
}

async function endsWithoutNewline(path: string): Promise<boolean> {
  let last = ''
  for await (const chunk of createReadStream(path, 'utf8')) last = (chunk as string).at(-1) ?? last
  return last !== '\n'
}
