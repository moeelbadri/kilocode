import { afterAll, describe, expect, test } from "bun:test"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Effect } from "effect"
import { Env } from "@/env"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { Config } from "@/config/config"
import * as ProviderModelVariants from "@/kilocode/provider/model-variants"
import { resolve } from "@/kilocode/provider/variants"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node])))

const MODELS = {
  object: "list",
  success: true,
  data: [
    {
      id: "claude-opus-5-5",
      variants: [
        { id: "low", request: { reasoning_effort: "low" } },
        { id: "medium", request: { reasoning_effort: "medium" } },
        { id: "high", request: { reasoning_effort: "high" } },
        { id: "xhigh", request: { reasoning_effort: "xhigh" } },
        { id: "max", request: { reasoning_effort: "max" } },
      ],
      default_variant: "medium",
    },
    {
      id: "deepseek-v4.1-flash-1214",
      variants: [
        { id: "none", request: { reasoning_effort: "none" } },
        { id: "low", request: { reasoning_effort: "low" } },
        { id: "high", request: { reasoning_effort: "high" } },
        { id: "max", request: { reasoning_effort: "max" } },
      ],
      default_variant: "high",
    },
    {
      id: "gemini-3.8-flash",
      variants: [
        { id: "low", request: { reasoning_effort: "low" } },
        { id: "medium", request: { reasoning_effort: "medium" } },
        { id: "high", request: { reasoning_effort: "high" } },
      ],
    },
  ],
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/v1/models") return Response.json(MODELS)
    return new Response("not found", { status: 404 })
  },
})

afterAll(() => {
  server.stop(true)
})

describe("provider model variant discovery", () => {
  test("parses provider /models variants and default variant", () => {
    const parsed = ProviderModelVariants.parse(MODELS)

    expect(Object.keys(parsed)).toEqual(["claude-opus-5-5", "deepseek-v4.1-flash-1214", "gemini-3.8-flash"])
    expect(Object.keys(parsed["claude-opus-5-5"].variants)).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(parsed["claude-opus-5-5"].variants.max).toEqual({ reasoningEffort: "max" })
    expect(parsed["claude-opus-5-5"].default).toBe("medium")
    expect(parsed["deepseek-v4.1-flash-1214"].variants.none).toEqual({ reasoningEffort: "none" })
    expect(parsed["deepseek-v4.1-flash-1214"].default).toBe("high")
    expect(parsed["gemini-3.8-flash"].default).toBeUndefined()
  })

  test("fetches /models with auth and caches the result", async () => {
    ProviderModelVariants.clearCache()
    const calls: Array<{ url: string; auth: string | null }> = []
    const fake = async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: new Headers(init?.headers).get("authorization") })
      return Response.json(MODELS)
    }

    const first = await ProviderModelVariants.fetchModels({
      baseURL: "http://provider.test/v1",
      apiKey: "secret",
      fetch: fake,
    })
    const second = await ProviderModelVariants.fetchModels({
      baseURL: "http://provider.test/v1/",
      apiKey: "secret",
      fetch: fake,
    })

    expect(Object.keys(first)).toContain("claude-opus-5-5")
    expect(second).toEqual(first)
    expect(calls).toEqual([{ url: "http://provider.test/v1/models", auth: "Bearer secret" }])
    ProviderModelVariants.clearCache()
  })

  test("hides /models failures", async () => {
    ProviderModelVariants.clearCache()
    let calls = 0
    const fake = async () => {
      calls++
      return new Response("no", { status: 500 })
    }

    expect(await ProviderModelVariants.fetchModels({ baseURL: "http://failure.test/v1", fetch: fake })).toEqual({})
    expect(await ProviderModelVariants.fetchModels({ baseURL: "http://failure.test/v1", fetch: fake })).toEqual({})
    expect(calls).toBe(1)
    ProviderModelVariants.clearCache()
  })

  test("resolves discovered variants below explicit config and above heuristics", () => {
    const model = {
      id: "test",
      api: { id: "test", npm: "@ai-sdk/openai-compatible", url: "" },
      capabilities: { reasoning: true },
      variants: {},
    } as any
    const generated = () => ({ high: { reasoningEffort: "high" } })
    const discovered = {
      low: { reasoningEffort: "low" },
      max: { reasoningEffort: "max" },
    }

    expect(
      resolve({ model, npm: "@ai-sdk/openai-compatible", generate: generated, discoveredVariants: discovered }),
    ).toEqual(discovered)
    expect(
      resolve({
        model,
        npm: "@ai-sdk/openai-compatible",
        generate: generated,
        discoveredVariants: discovered,
        providerVariants: { high: { reasoningEffort: "high" } },
      }),
    ).toEqual({ high: { reasoningEffort: "high" } })
    expect(
      resolve({
        model,
        npm: "@ai-sdk/openai-compatible",
        generate: generated,
        discoveredVariants: discovered,
        modelVariants: { medium: { reasoningEffort: "medium" } },
      }),
    ).toEqual({ medium: { reasoningEffort: "medium" } })
    expect(resolve({ model, npm: "@ai-sdk/openai-compatible", generate: generated })).toEqual({
      high: { reasoningEffort: "high" },
    })
  })
})

it.instance(
  "discovers Infinity Router effort variants from /models for configured models",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const provider = providers[ProviderV2.ID.make("infinity-router")]
      const opus = provider?.models["claude-opus-5-5"]
      const deepseek = provider?.models["deepseek-v4.1-flash-1214"]
      const gemini = provider?.models["gemini-3.8-flash"]
      const custom = provider?.models["custom-opus"]

      expect(Object.keys(opus?.variants ?? {})).toEqual(["low", "medium", "high", "xhigh", "max"])
      expect(opus?.variants?.max).toEqual({ reasoningEffort: "max" })
      expect(opus?.variantDefault).toBe("medium")

      expect(Object.keys(deepseek?.variants ?? {})).toEqual(["none", "low", "high", "max"])
      expect(deepseek?.variantDefault).toBe("high")

      expect(Object.keys(gemini?.variants ?? {})).toEqual(["low", "medium", "high"])
      expect(gemini?.variants?.max).toBeUndefined()

      expect(Object.keys(custom?.variants ?? {})).toEqual(["low"])
      expect(custom?.variantDefault).toBeUndefined()
    }),
  {
    config: {
      provider: {
        "infinity-router": {
          name: "Infinity Router",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test", baseURL: `${server.url}v1` },
          models: {
            "claude-opus-5-5": { name: "Opus 5.5", reasoning: true },
            "deepseek-v4.1-flash-1214": { name: "DeepSeek V4.1 Flash", reasoning: true },
            "gemini-3.8-flash": { name: "Gemini 3.8 Flash" },
            "custom-opus": {
              name: "Custom Opus",
              id: "claude-opus-5-5",
              reasoning: true,
              variants: { low: { reasoningEffort: "low" } },
            },
          },
        },
      },
    } as Config.Info,
  },
)
