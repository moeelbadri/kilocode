import { expect } from "bun:test"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Effect } from "effect"
import { Env } from "@/env"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { Config } from "@/config/config"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node])))

const variants = (entries: Record<string, Record<string, unknown>>) => entries

it.instance(
  "uses configured variants instead of inferred reasoning efforts",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["qwen-custom"]

      expect(Object.keys(model?.variants ?? {})).toEqual(["custom"])
      expect(model?.variants?.high).toBeUndefined()
      expect(model?.variants?.custom).toEqual({ reasoningEffort: "custom" })
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "qwen-custom": {
              name: "Qwen Custom",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
              variants: {
                high: { disabled: true },
                custom: { reasoningEffort: "custom" },
              },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "inherits provider variants when the model has no override",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("infinity-router")]?.models["router-model"]
      const provider = providers[ProviderV2.ID.make("infinity-router")]

      expect(Object.keys(model?.variants ?? {})).toEqual(["low", "high", "max"])
      expect(model?.variants?.high).toEqual({ reasoningEffort: "high" })
      expect(provider?.options.variants).toBeUndefined()
    }),
  {
    config: {
      provider: {
        "infinity-router": {
          name: "Infinity Router",
          npm: "@ai-sdk/openai-compatible",
          variants: variants({
            low: { reasoningEffort: "low" },
            high: { reasoningEffort: "high" },
            max: { reasoningEffort: "max" },
          }),
          options: { apiKey: "test" },
          models: {
            "router-model": {
              name: "Router Model",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    } as Config.Info,
  },
)

it.instance(
  "model variants replace the provider map instead of merging with it",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("infinity-router")]?.models["narrow-model"]

      expect(Object.keys(model?.variants ?? {})).toEqual(["low"])
      expect(model?.variants?.low).toEqual({ reasoningEffort: "low" })
      expect(model?.variants?.high).toBeUndefined()
      expect(model?.variants?.max).toBeUndefined()
    }),
  {
    config: {
      provider: {
        "infinity-router": {
          name: "Infinity Router",
          npm: "@ai-sdk/openai-compatible",
          variants: variants({
            low: { reasoningEffort: "low" },
            high: { reasoningEffort: "high" },
            max: { reasoningEffort: "max" },
          }),
          options: { apiKey: "test" },
          models: {
            "narrow-model": {
              name: "Narrow Model",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
              variants: { low: { reasoningEffort: "low" } },
            },
          },
        },
      },
    } as Config.Info,
  },
)

it.instance(
  "a disable-only map removes entries from the inherited variants",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const provider = providers[ProviderV2.ID.make("infinity-router")]

      expect(Object.keys(provider?.models["without-high"]?.variants ?? {})).toEqual(["low", "max"])
      expect(Object.keys(provider?.models["inherits"]?.variants ?? {})).toEqual(["low", "high", "max"])
    }),
  {
    config: {
      provider: {
        "infinity-router": {
          name: "Infinity Router",
          npm: "@ai-sdk/openai-compatible",
          variants: variants({
            low: { reasoningEffort: "low" },
            high: { reasoningEffort: "high" },
            max: { reasoningEffort: "max" },
          }),
          options: { apiKey: "test" },
          models: {
            "without-high": {
              name: "Without High",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
              variants: { high: { disabled: true } },
            },
            inherits: {
              name: "Inherits",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    } as Config.Info,
  },
)

it.instance(
  "reasoning false suppresses provider variants",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("infinity-router")]?.models["no-reasoning"]

      expect(model?.variants).toEqual({})
    }),
  {
    config: {
      provider: {
        "infinity-router": {
          name: "Infinity Router",
          npm: "@ai-sdk/openai-compatible",
          variants: variants({ low: { reasoningEffort: "low" }, high: { reasoningEffort: "high" } }),
          options: { apiKey: "test" },
          models: {
            "no-reasoning": {
              name: "No Reasoning",
              reasoning: false,
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    } as Config.Info,
  },
)

it.instance(
  "generates fallback reasoning efforts for custom models without reasoning metadata",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["default-reasoning"]

      expect(Object.keys(model?.variants ?? {})).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "default-reasoning": {
              name: "Default Reasoning",
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "skips fallback reasoning efforts when a custom model explicitly disables reasoning",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["no-reasoning"]

      expect(model?.variants).toEqual({})
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "no-reasoning": {
              name: "No Reasoning",
              reasoning: false,
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    },
  },
)
