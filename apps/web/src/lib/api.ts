import type { Filters } from '@harness-dashboard/shared'

export class ApiError extends Error {
  constructor(public status: number) {
    super(`API ${status}`)
  }
}

let unauthorized = () => {}
/** Called when the server no longer knows who is asking. */
export const onUnauthorized = (handler: () => void) => (unauthorized = handler)

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-store' })
  if (response.status === 401) unauthorized()
  if (!response.ok) throw new ApiError(response.status)
  return (await response.json()) as T
}

export function withFilters(path: string, filters: Filters): string {
  const query = new URLSearchParams({ period: filters.period })
  if (filters.project) query.set('project', filters.project)
  if (filters.includeTests) query.set('includeTests', '1')
  return `${path}?${query}`
}
