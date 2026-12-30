import { omit } from "remeda"
import type { Provider } from "@/provider/provider"
import { isRecord } from "@/util/record"
import { reasoningSummary } from "./reasoning-summary"

const PACKAGES = new Set(["@ai-sdk/openai-compatible", "@ai-sdk/openai", "@ai-sdk/anthropic"])
const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"]

type Variants = NonNullable<Provider.Model["variants"]>
type ConfigVariants = Readonly<Record<string, Readonly<Record<string, unknown>> | null>>

function clean(input: ConfigVariants): Variants {
  const result: Variants = {}
  for (const [id, value] of Object.entries(input)) {
    if (!isRecord(value) || value.disabled === true) continue
    const options = { ...value }
    delete options.disabled
    result[id] = options
  }
  return result
}

// A map whose entries only disable variants removes them from the inherited set instead of replacing it.
function removals(input: ConfigVariants) {
  const entries = Object.entries(input)
  if (entries.length === 0) return
  if (entries.some(([, value]) => isRecord(value) && value.disabled !== true)) return
  return entries.map(([id]) => id)
}

function fallback(model: Provider.Model, npm: unknown): Variants {
  return Object.fromEntries(
    EFFORTS.map((effort) => {
      if (npm === "@ai-sdk/anthropic") {
        return [effort, effort === "none" ? { thinking: { type: "disabled" } } : { effort }]
      }
      if (npm === "@ai-sdk/openai") {
        return [
          effort,
          {
            reasoningEffort: effort,
            reasoningSummary: reasoningSummary(model),
            include: ["reasoning.encrypted_content"],
          },
        ]
      }
      return [effort, { reasoningEffort: effort }]
    }),
  )
}

export function resolve(input: {
  model: Provider.Model
  npm: unknown
  generate: (model: Provider.Model) => Variants
  modelVariants?: ConfigVariants
  providerVariants?: ConfigVariants
  discoveredVariants?: ConfigVariants
  disabled?: boolean
  fallback?: boolean
}): Variants {
  if (input.modelVariants !== undefined) {
    if (input.modelVariants === input.model.variants) return input.model.variants ?? {}
    const removed = removals(input.modelVariants)
    if (removed) return omit(resolve({ ...input, modelVariants: undefined }), removed)
    return clean(input.modelVariants)
  }
  if (input.disabled) return {}
  if (input.providerVariants !== undefined) {
    const removed = removals(input.providerVariants)
    if (removed) return omit(resolve({ ...input, providerVariants: undefined }), removed)
    return clean(input.providerVariants)
  }
  if (input.discoveredVariants !== undefined) {
    const discovered = clean(input.discoveredVariants)
    if (Object.keys(discovered).length > 0) return discovered
  }

  const generated = input.generate(input.model)
  if (Object.keys(generated).length > 0) return generated
  if (input.fallback === false) return generated

  const supported = typeof input.npm === "string" && PACKAGES.has(input.npm) && input.model.api.npm === input.npm
  return supported ? fallback(input.model, input.npm) : generated
}

export type { ConfigVariants, Variants }
