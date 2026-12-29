import { isRecord } from "@/util/record"

export type Discovered = {
  readonly variants: Record<string, Record<string, unknown>>
  readonly default?: string
}

const ttl = 5 * 60 * 1000
const failureTtl = 30 * 1000
const timeout = 3000
const cache = new Map<string, { expires: number; value: Record<string, Discovered> }>()

function camelKey(key: string) {
  return key.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase())
}

function options(request: unknown) {
  if (!isRecord(request)) return
  const entries = Object.entries(request).filter(([, value]) => value !== undefined && value !== null)
  if (entries.length === 0) return
  const result: Record<string, unknown> = {}
  for (const [key, value] of entries) result[camelKey(key)] = value
  return result
}

export function parse(body: unknown): Record<string, Discovered> {
  if (!isRecord(body) || !Array.isArray(body.data)) return {}
  const result: Record<string, Discovered> = {}
  for (const item of body.data) {
    if (!isRecord(item) || typeof item.id !== "string" || !Array.isArray(item.variants)) continue
    const variants: Record<string, Record<string, unknown>> = {}
    for (const entry of item.variants) {
      if (!isRecord(entry) || typeof entry.id !== "string" || entry.id.length === 0) continue
      const mapped = options(entry.request)
      if (!mapped) continue
      variants[entry.id] = mapped
    }
    if (Object.keys(variants).length === 0) continue
    result[item.id] = {
      variants,
      ...(typeof item.default_variant === "string" ? { default: item.default_variant } : {}),
    }
  }
  return result
}

export async function fetchModels(input: {
  baseURL: string
  apiKey?: string
  headers?: Record<string, string>
  timeout?: number
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
}): Promise<Record<string, Discovered>> {
  const url = `${input.baseURL.replace(/\/+$/, "")}/models`
  const key = JSON.stringify([url, input.apiKey ?? "", input.headers ?? {}])
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value

  const request = input.fetch ?? fetch
  const headers: Record<string, string> = { accept: "application/json", ...(input.headers ?? {}) }
  const hasAuth = Object.keys(headers).some((name) => name.toLowerCase() === "authorization")
  if (input.apiKey && !hasAuth) headers.authorization = `Bearer ${input.apiKey}`

  try {
    const response = await request(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(input.timeout ?? timeout),
    })
    if (!response.ok) {
      cache.set(key, { expires: Date.now() + failureTtl, value: {} })
      return {}
    }
    const value = parse(await response.json())
    cache.set(key, { expires: Date.now() + ttl, value })
    return value
  } catch {
    cache.set(key, { expires: Date.now() + failureTtl, value: {} })
    return {}
  }
}

export function clearCache() {
  cache.clear()
}
