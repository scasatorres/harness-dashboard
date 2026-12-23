import { createHash, timingSafeEqual } from 'node:crypto'
import express, { type RequestHandler } from 'express'
import { INGEST_LIMITS as MAX, MIN_TOKEN_LENGTH, type IngestPayload } from '@harness-dashboard/shared'
import type { CloudStore } from './store'

/** Says where the body is wrong, never what it holds. */
class Invalid extends Error {}

type Check = (value: unknown, at: string) => void

const fail = (at: string): never => {
  throw new Invalid(at)
}

// jsonb accepts neither NUL nor unpaired surrogates.
const text =
  (max: number, pattern?: RegExp): Check =>
  (v, at) => {
    if (typeof v !== 'string' || v.length > max || v.includes('\0') || !v.isWellFormed()) fail(at)
    if (pattern && !pattern.test(v as string)) fail(at)
  }
const amount: Check = (v, at) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail(at)
}
const flag: Check = (v, at) => {
  if (typeof v !== 'boolean') fail(at)
}
const nullable =
  (check: Check): Check =>
  (v, at) => {
    if (v !== null) check(v, at)
  }
const list =
  (check: Check, max: number): Check =>
  (v, at) => {
    if (!Array.isArray(v) || v.length > max) fail(at)
    for (const [i, item] of (v as unknown[]).entries()) check(item, `${at}[${i}]`)
  }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Exactly these fields: an unknown one rejects the whole request. */
const object =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (v, at) => {
    if (!isObject(v)) return fail(at)
    for (const key of Object.keys(v)) {
      if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key)) fail(`${at}: unknown field`)
    }
    for (const [key, check] of Object.entries(required)) check(v[key], `${at}.${key}`)
    for (const [key, check] of Object.entries(optional)) if (v[key] !== undefined) check(v[key], `${at}.${key}`)
  }

const RESERVED = ['__proto__', 'constructor', 'prototype']

/** An object whose keys are data. `__proto__` is never one of them. */
const record =
  (key: Check, value: Check, max: number, reserved = RESERVED): Check =>
  (v, at) => {
    if (!isObject(v) || Object.keys(v).length > max) return fail(at)
    for (const [k, item] of Object.entries(v)) {
      if (reserved.includes(k)) fail(at)
      key(k, at)
      value(item, `${at}.*`)
    }
  }

const name = text(MAX.name)
/** Right shape and a date that exists: JavaScript rolls 30 February over to March. */
const date = (max: number, pattern: RegExp): Check => {
  const shape = text(max, pattern)
  return (v, at) => {
    shape(v, at)
    const written = (v as string).slice(0, 19)
    const time = Date.parse((v as string).length === 10 ? `${written}T00:00:00Z` : `${written}Z`)
    if (Number.isNaN(time) || !new Date(time).toISOString().startsWith(written)) fail(at)
  }
}
const day = date(10, /^20\d\d-\d\d-\d\d$/)
const instant = date(30, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/)
const tokens = { input: amount, cacheWrite5m: amount, cacheWrite1h: amount, cacheRead: amount, output: amount }

const part = object(
  {
    agent: name,
    firstAt: nullable(instant),
    lastAt: nullable(instant),
    usage: list(
      object({ day, model: name, longPrompt: flag, usOnly: flag, fast: flag, webSearches: amount, ...tokens }),
      MAX.usage,
    ),
    skills: list(object({ name, day, uses: amount }), MAX.skills),
    skippedLines: amount,
    aiTitle: nullable(text(MAX.title)),
    customTitle: nullable(text(MAX.title)),
    prs: list(object({ number: amount, url: text(MAX.url, /^https:\/\//), repository: name }), MAX.prs),
    costState: nullable(object({ totalCostUsd: amount, models: record(name, object({ ...tokens, costUsd: amount }), MAX.models) })),
    foreignMessages: flag,
  },
  { skill: nullable(name) },
)

const window = object({ usedPercentage: amount, resetsAt: amount })

const payload = object(
  {},
  {
    sessions: list(
      object({
        schemaVersion: amount,
        id: text(80, /^[\w-]+$/),
        project: name,
        isTest: flag,
        // Only opaque keys: a log's path cannot be stored.
        parts: record(text(10, /^(main|sub-\d{1,5})$/), part, MAX.parts),
      }),
      MAX.sessions,
    ),
    quota: list(
      object({ at: (v, at) => (Number.isSafeInteger(v) && (v as number) >= 0 ? undefined : fail(at)) }, { fiveHour: window, sevenDay: window }),
      MAX.quota,
    ),
    catalog: object({
      skills: list(name, MAX.names),
      // Keyed by skill name: `constructor` and `prototype` are valid ones.
      preloadedBy: record(name, list(name, MAX.names), MAX.names, ['__proto__']),
    }),
  },
)

/** The payload, or the place where it is wrong. */
export function parseIngest(body: unknown): { payload: IngestPayload } | { invalid: string } {
  try {
    payload(body, 'body')
    return { payload: body as IngestPayload }
  } catch (error) {
    if (error instanceof Invalid) return { invalid: error.message }
    throw error
  }
}

const digest = (s: string) => createHash('sha256').update(s).digest()

export function ingestRoute(store: CloudStore, token: string): RequestHandler[] {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`The ingest token needs ${MIN_TOKEN_LENGTH} characters or more.`)
  const expected = digest(`Bearer ${token}`)
  const empty = new WeakSet<object>()
  return [
    // Before reading the body: nothing is parsed for a stranger.
    (req, res, next) => {
      // Digests have the same length, so the comparison takes constant time.
      if (timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) return next()
      res.status(401).json({ error: 'unauthorized' })
    },
    // The parser turns an empty body into {}, which would pass as "nothing to send".
    express.json({ limit: MAX.bytes, verify: (req, _res, body) => void (body.length === 0 && empty.add(req)) }),
    async (req, res) => {
      if (empty.has(req)) {
        res.status(400).json({ error: 'invalid-payload', at: 'body' })
        return
      }
      const parsed = parseIngest(req.body)
      if ('invalid' in parsed) {
        res.status(400).json({ error: 'invalid-payload', at: parsed.invalid })
        return
      }
      await store.ingest(parsed.payload)
      res.json({ ok: true })
    },
  ]
}
