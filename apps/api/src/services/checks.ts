/** Generic checks of an unknown value, to describe the data that is accepted. */

/** Says where the body is wrong, never what it holds. */
export class Invalid extends Error {}

export type Check = (value: unknown, at: string) => void

export const fail = (at: string): never => {
  throw new Invalid(at)
}

// jsonb accepts neither NUL nor unpaired surrogates.
export const text =
  (max: number, pattern?: RegExp): Check =>
  (v, at) => {
    if (typeof v !== 'string' || v.length > max || v.includes('\0') || !v.isWellFormed()) fail(at)
    if (pattern && !pattern.test(v as string)) fail(at)
  }
export const amount: Check = (v, at) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail(at)
}
export const flag: Check = (v, at) => {
  if (typeof v !== 'boolean') fail(at)
}
export const nullable =
  (check: Check): Check =>
  (v, at) => {
    if (v !== null) check(v, at)
  }
export const list =
  (check: Check, max: number): Check =>
  (v, at) => {
    if (!Array.isArray(v) || v.length > max) fail(at)
    for (const [i, item] of (v as unknown[]).entries()) check(item, `${at}[${i}]`)
  }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Exactly these fields: an unknown one rejects the whole request. */
export const object =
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
export const record =
  (key: Check, value: Check, max: number, reserved = RESERVED): Check =>
  (v, at) => {
    if (!isObject(v) || Object.keys(v).length > max) return fail(at)
    for (const [k, item] of Object.entries(v)) {
      if (reserved.includes(k)) fail(at)
      key(k, at)
      value(item, `${at}.*`)
    }
  }

/** Right shape and a date that exists: JavaScript rolls 30 February over to March. */
export const date = (max: number, pattern: RegExp): Check => {
  const shape = text(max, pattern)
  return (v, at) => {
    shape(v, at)
    const written = (v as string).slice(0, 19)
    const time = Date.parse((v as string).length === 10 ? `${written}T00:00:00Z` : `${written}Z`)
    if (Number.isNaN(time) || !new Date(time).toISOString().startsWith(written)) fail(at)
  }
}
