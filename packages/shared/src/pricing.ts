import type { UsageBucket } from './types'

// List prices of the API in USD per million tokens.
// Source: platform.claude.com/docs/en/about-claude/pricing
export const PRICES_DATE = '2026-12-23'

interface Rates {
  input: number
  write5m: number
  write1h: number
  read: number
  output: number
}

const rates = (input: number, write5m: number, write1h: number, read: number, output: number): Rates => ({
  input,
  write5m,
  write1h,
  read,
  output,
})

const OPUS_5_5 = rates(4, 5, 8, 0.2, 20)
const OPUS = rates(5, 6.25, 10, 0.5, 25)
const SONNET_5_5 = rates(2, 2.5, 4, 0.1, 10)
const SONNET_4 = rates(3, 3.75, 6, 0.3, 15)

const PRICES: Record<string, Rates> = {
  'claude-fable-5-2': rates(8, 10, 16, 0.2, 40),
  'claude-fable-5-1': rates(10, 12.5, 20, 0.25, 50),
  'claude-fable-5': rates(10, 12.5, 20, 1, 50),
  'claude-opus-5-6': OPUS_5_5,
  'claude-opus-5-5': OPUS_5_5,
  'claude-opus-5': OPUS,
  'claude-opus-4-8': OPUS,
  'claude-opus-4-7': OPUS,
  'claude-opus-4-6': OPUS,
  'claude-opus-4-5': OPUS,
  'claude-sonnet-5-6': SONNET_5_5,
  'claude-sonnet-5-5': SONNET_5_5,
  'claude-sonnet-5': rates(2, 2.5, 4, 0.2, 10),
  'claude-sonnet-4-6': SONNET_4,
  'claude-sonnet-4-5': SONNET_4,
  'claude-haiku-5-5': rates(0.1, 0.125, 0.2, 0.01, 0.5),
  'claude-haiku-4-5': rates(1, 1.25, 2, 0.1, 5),
}

// Prompts over 100k tokens (input + cache read + cache write, per request).
const LONG_PROMPT_PRICES: Record<string, Rates> = {
  'claude-haiku-5-5': rates(0.5, 0.625, 1, 0.05, 2.5),
}

const FAST_PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-6': { input: 8, output: 40 },
  'claude-opus-5-5': { input: 8, output: 40 },
  'claude-opus-5': { input: 10, output: 50 },
  'claude-fable-5-2': { input: 16, output: 80 },
}

const WEB_SEARCH_USD = 10 / 1000
const US_ONLY_MULTIPLIER = 1.1

export const LONG_PROMPT_TOKENS = 100_000

export function modelKey(model: string): string {
  return model.replace(/\[.*\]$/, '').replace(/-\d{8}$/, '')
}

function ratesFor(bucket: UsageBucket): Rates | null {
  const key = modelKey(bucket.model)
  const base = (bucket.longPrompt ? LONG_PROMPT_PRICES[key] : undefined) ?? PRICES[key]
  if (!base) return null
  if (!bucket.fast) return base
  const fast = FAST_PRICES[key]
  if (!fast) return null
  const factor = fast.input / base.input
  return rates(fast.input, base.write5m * factor, base.write1h * factor, base.read * factor, fast.output)
}

/** Equivalent cost in USD, or null when the model has no known price. */
export function bucketCost(bucket: UsageBucket): number | null {
  const price = ratesFor(bucket)
  if (!price) return null
  const tokenUsd =
    (bucket.input * price.input +
      bucket.cacheWrite5m * price.write5m +
      bucket.cacheWrite1h * price.write1h +
      bucket.cacheRead * price.read +
      bucket.output * price.output) /
    1_000_000
  return tokenUsd * (bucket.usOnly ? US_ONLY_MULTIPLIER : 1) + bucket.webSearches * WEB_SEARCH_USD
}
