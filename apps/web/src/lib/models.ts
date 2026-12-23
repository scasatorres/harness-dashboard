import { modelKey } from '@harness-dashboard/shared'

export type Family = 'opus' | 'sonnet' | 'haiku' | 'other'

export function familyOf(model: string): Family {
  return (['opus', 'sonnet', 'haiku'] as const).find((f) => model.includes(f)) ?? 'other'
}

/** "claude-sonnet-6-0-preview" reads as "Sonnet 6.0 preview"; unknown shapes stay as they are. */
export function modelName(model: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-(.+))?$/.exec(modelKey(model))
  if (!match) return model
  const [, family, major, minor, rest] = match
  const name = family!.charAt(0).toUpperCase() + family!.slice(1)
  return `${name} ${major}${minor ? `.${minor}` : ''}${rest ? ` ${rest.replaceAll('-', ' ')}` : ''}`
}
